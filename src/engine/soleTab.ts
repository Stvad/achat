/**
 * Makes sure one tab at a time runs the engine. Two would race to use the same
 * single-use refresh token, which signs the device out, and would write to the same
 * encryption store.
 */
const NAME = 'achat-client'
const ENGINE = 'achat-engine'
const LOGIN = 'achat-login'
const SHARES = 'achat-shares-login'
const [PLEASE, ALIVE] = ['hand over', 'alive']
const ASK_AGAIN_MS = 1000
/** Asked this often without an answer, the tab with the claim must be frozen. */
const UNANSWERED = 7
/** Ending an engine or finishing an erasing takes less. After that the tab must be stuck. */
const ENDS_WITHIN_MS = 30_000
/** Usually it takes much less. Somebody waits for achat meanwhile, and both sides cope with an engine that doesn't wait (renewals.ts). */
const RENEWS_WITHIN_MS = 3000
/** More than the service worker may take (WITHIN_MS in public/sw/login.js). */
const HELD_AT_MOST_MS = 9000
/** Much less than it takes to be thought frozen. */
const FRESH_MS = 2000
/** After that long the browser doesn't say. */
const SILENT_MS = 1000

export interface Claim {
  release(): void
  /** Asks the browser, because a tab that was frozen, or busy with a question to the person, may not
   *  have heard yet that another one took its place. */
  isHeld(): Promise<boolean>
}

/** Which page or worker has the lock, by the browser's own id for it. */
const holder = async (name: string): Promise<string | undefined> => (await navigator.locks.query()).held?.find(lock => lock.name === name)?.clientId

/** For the one that has the lock now, until somebody takes it: asks the browser whether it still does. Null if
 *  the browser fails to say. That nobody has it is an answer: then the one that took it is gone already. */
const watchLock = (name: string): (() => Promise<boolean | null>) => {
  const ask = () => holder(name).then(id => id ?? 'nobody', () => null)
  const me = ask()
  const isHeld = async (): Promise<boolean | null> => {
    const asked = Date.now()
    const [now, mine] = await Promise.all([ask(), me])
    // This tab may have been frozen while the answer was on its way.
    if (Date.now() - asked >= FRESH_MS) return isHeld()
    return now === null || mine === null || mine === 'nobody' ? null : now === mine
  }
  return isHeld
}

/** Resolves once this tab is the only one.
 *  `onTakenOver` must stop the engine, and resolve once it has ended. When `tooLate`, another tab
 *  already has the claim, so the engine must not even finish what it was writing. */
export const claimTab = (onTakenOver: (tooLate: boolean) => Promise<void>): Promise<Claim> => {
  const channel = new BroadcastChannel(NAME)
  return new Promise((claimed, failed) => {
    const waiting = new AbortController()
    let unanswered = 0
    let asking: ReturnType<typeof setTimeout>
    // Again and again, because the claim can pass to a tab that wasn't listening yet.
    const ask = () => {
      if (unanswered++ === UNANSWERED) return waiting.abort()
      channel.postMessage(PLEASE)
      asking = setTimeout(ask, ASK_AGAIN_MS)
    }
    channel.onmessage = ({data}) => {
      if (data === ALIVE) unanswered = 0
    }
    const hold = () =>
      new Promise<void>(resolve => {
        clearTimeout(asking)
        channel.postMessage(ALIVE) // or others that gave up on a frozen tab would take the claim from this one
        let released = false
        const release = () => {
          released = true
          channel.close()
          resolve()
        }
        let endingSince: number | null = null
        channel.onmessage = ({data}) => {
          if (data !== PLEASE || (endingSince !== null && Date.now() - endingSince > ENDS_WITHIN_MS)) return
          channel.postMessage(ALIVE)
          if (endingSince !== null) return
          endingSince = Date.now()
          void onTakenOver(false).finally(release)
        }
        const isHeld = watchLock(NAME)
        claimed({release, isHeld: async () => {
          const held = await isHeld()
          if (held === null && !released) throw new Error('The browser doesn’t say which tab has achat.')
          return held === true && !released
        }})
      })
    ask()
    navigator.locks
      .request(NAME, {signal: waiting.signal}, hold)
      .catch(error => {
        if (!waiting.signal.aborted) throw error
        return navigator.locks.request(NAME, {steal: true}, hold)
      })
      .catch(error => {
        clearTimeout(asking)
        channel.close()
        // An abort means that another tab stole the lock while this one was frozen.
        return (error as Error).name === 'AbortError' ? onTakenOver(true) : failed(error)
      })
  })
}

/**
 * For the engine's worker, before it opens anything. A page that waits for an answer to `confirm`
 * looks frozen to other tabs, but its worker goes on. So the workers have a lock too, which each
 * new one takes from the one before, and `onReplaced` has to end that at once. A worker that was
 * frozen may go on for a moment before it hears of that, so it can ask with what this resolves to.
 * That says no only if another surely took its place: who gets a no doesn't save its login.
 */
export const replaceWorker = (onReplaced: () => void): Promise<() => Promise<boolean>> => new Promise((placed, failed) => {
  let running = false
  navigator.locks.request(ENGINE, {steal: true}, () => {
    running = true
    const isHeld = watchLock(ENGINE)
    placed(async () => {
      for (;;) {
        const asked = Date.now()
        const held = await Promise.race([isHeld(), new Promise<null>(resolve => setTimeout(resolve, SILENT_MS, null))])
        if (held !== null) return held
        if (Date.now() - asked < FRESH_MS) return true // or it was frozen meanwhile, and has to ask again
      }
    })
    return new Promise<never>(() => {})
  }).catch(error => (running ? onReplaced() : failed(error)))
})

/** While achat is closed, the service worker may be renewing the login (public/sw/login.js). An engine that read the old one meanwhile would
 *  use it a second time. For a worker that has the engine's place already: then no other renewal begins. */
export const untilLoginIsFree = (): Promise<void> =>
  navigator.locks.request(LOGIN, {signal: AbortSignal.timeout(RENEWS_WITHIN_MS)}, async () => {}).catch(() => {})

/** From then on the service worker may renew the login also while this engine is there, because it may be asleep. An engine that says so has
 *  to hold the login while it renews it itself, and looks first whether there's a newer one (renewals.ts). */
export const shareLogin = (): Promise<void> => new Promise(resolve => {
  navigator.locks.request(SHARES, {mode: 'shared'}, () => {
    resolve()
    return new Promise<never>(() => {})
  }).catch(() => resolve())
})

/** While this has it, nobody else renews the login. Resolves to what gives it back. If somebody else has it for too long, nobody waits. */
export const holdLogin = (): Promise<() => void> => new Promise(held => {
  navigator.locks.request(LOGIN, {signal: AbortSignal.timeout(HELD_AT_MOST_MS)}, () => new Promise<void>(held)).catch(() => held(() => {}))
})

export const isTabFree = async (): Promise<boolean> => (await holder(NAME)) === undefined

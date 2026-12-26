/**
 * Makes sure one tab at a time runs the engine. Two would race to use the same
 * single-use refresh token, which signs the device out, and would write to the same
 * encryption store.
 */
const NAME = 'achat-client'
const [PLEASE, ALIVE] = ['hand over', 'alive']
const ASK_AGAIN_MS = 1000
/** Asked this often without an answer, the tab with the claim must be frozen. */
const UNANSWERED = 7
/** Ending an engine or finishing an erasing takes less. After that the tab must be stuck. */
const ENDS_WITHIN_MS = 30_000
/** Much less than it takes to be thought frozen. */
const FRESH_MS = 2000

export interface Claim {
  release(): void
  /** Asks the browser, because a tab that was frozen, or busy with a question to the person, may not
   *  have heard yet that another one took its place. */
  isHeld(): Promise<boolean>
}

/** Which page has the claim, by the browser's own id for it. */
const holder = async (): Promise<string | undefined> => (await navigator.locks.query()).held?.find(lock => lock.name === NAME)?.clientId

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
        const me = holder()
        const isHeld = async (): Promise<boolean> => {
          const asked = Date.now()
          const held = await holder() === await me
          // This tab may have been frozen while the answer was on its way.
          return Date.now() - asked < FRESH_MS ? held && !released : isHeld()
        }
        claimed({release, isHeld})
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
 * new one takes from the one before, and `onReplaced` has to end that at once.
 */
export const replaceWorker = (onReplaced: () => void): Promise<void> => new Promise((placed, failed) => {
  let running = false
  navigator.locks.request('achat-engine', {steal: true}, () => {
    running = true
    placed()
    return new Promise<never>(() => {})
  }).catch(error => (running ? onReplaced() : failed(error)))
})

export const isTabFree = async (): Promise<boolean> => (await holder()) === undefined

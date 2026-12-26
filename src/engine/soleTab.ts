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
        const release = () => {
          channel.close()
          resolve()
        }
        let ending: Promise<void> | null = null
        channel.onmessage = ({data}) => {
          if (data !== PLEASE) return
          channel.postMessage(ALIVE)
          ending ??= onTakenOver(false).finally(release)
        }
        const me = holder()
        claimed({release, isHeld: async () => await holder() === await me})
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

export const isTabFree = async (): Promise<boolean> => (await holder()) === undefined

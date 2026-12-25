/**
 * Makes sure one tab at a time runs the Matrix client. Two would race to use the same
 * single-use refresh token, which signs the device out, and would write to the same
 * encryption store.
 */
const NAME = 'achat-client'
const HANDOVER_MS = 3000

/** Resolves once this tab is the only one, with a function that gives the claim up.
 *  `onTakenOver` must stop the client. */
export const claimTab = (onTakenOver: () => void): Promise<() => void> => {
  const channel = new BroadcastChannel(NAME)
  return new Promise((claimed, failed) => {
    const hold = () =>
      new Promise<void>(resolve => {
        const release = () => {
          channel.close()
          resolve()
        }
        channel.onmessage = () => {
          onTakenOver()
          release()
        }
        claimed(release)
      })
    const waiting = new AbortController()
    // A frozen background tab can't answer, so stop asking after a while and take the lock.
    const timer = setTimeout(() => waiting.abort(), HANDOVER_MS)
    const holdOnce = () => {
      clearTimeout(timer)
      return hold()
    }
    channel.postMessage('hand over')
    navigator.locks
      .request(NAME, {signal: waiting.signal}, holdOnce)
      .catch(error => {
        if (!waiting.signal.aborted) throw error
        return navigator.locks.request(NAME, {steal: true}, hold)
      })
      // Rejects when another tab stole the lock while this one was frozen.
      .catch(error => ((error as Error).name === 'AbortError' ? onTakenOver() : failed(error)))
  })
}

export const isTabFree = async (): Promise<boolean> => !(await navigator.locks.query()).held?.some(lock => lock.name === NAME)

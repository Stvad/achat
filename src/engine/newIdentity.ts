import {urlOf} from './syncBrake'

/** The engine sets no limit to a request, and all questions about keys wait for this one. */
const LONGEST_MS = 30_000

/** Stands between the engine and the network, for when this device makes new public keys for the account. The engine deletes its private ones as soon as the
 *  server names other public ones, taking it that another device replaced them. An answer to a question from before the new ones still names the old. So if new
 *  ones were sent before that answer was here to its end, this asks again, once the server has said whether it took them. */
export const askAgainAfterNewIdentity = (send: typeof fetch): typeof fetch => {
  let taken = 0
  let uploading: Promise<unknown> = Promise.resolve()
  const upload: typeof fetch = async (input, init) => {
    const limit = new AbortController()
    const own = init?.signal ?? (input instanceof Request ? input.signal : null)
    const tooLong = new Promise<never>((_, reject) => { limit.signal.addEventListener('abort', () => reject(limit.signal.reason as Error)) })
    const timer = setTimeout(() => limit.abort(new TypeError('The server didn’t answer in time')), LONGEST_MS)
    return Promise.race([send(input, {...init, signal: own ? AbortSignal.any([own, limit.signal]) : limit.signal}), tooLong]).finally(() => clearTimeout(timer))
  }
  return async (input, init) => {
    const {pathname} = urlOf(input)
    if (pathname.endsWith('/keys/device_signing/upload')) {
      const answer = upload(input, init)
      // Without an answer the server may have taken them all the same.
      uploading = Promise.all([uploading, answer.then(({ok}) => { if (ok) taken++ }, () => { taken++ })])
      return answer
    }
    if (!pathname.endsWith('/keys/query')) return send(input, init)
    for (let next = input; ;) {
      const before = taken
      const again = next instanceof Request ? next.clone() : next // the first goes out itself: WebKit loses the signal of a copy
      const answer = await send(next, init)
      await answer.clone().arrayBuffer()
      for (let last; last !== uploading;) await (last = uploading)
      if (taken === before) return answer
      next = again
    }
  }
}

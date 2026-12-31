import {urlOf} from './syncBrake'

/** Stands between the engine and the network, for when this device makes new public keys for the account. The engine deletes its private ones as soon as the
 *  server names other public ones, taking it that another device replaced them. An answer to a question from before the new ones still names the old. So if new
 *  ones were sent since the engine asked, this asks again, once the server has said whether it took them. */
export const askAgainAfterNewIdentity = (send: typeof fetch): typeof fetch => {
  let taken = 0
  const underWay = new Set<Promise<unknown>>()
  return async (input, init) => {
    const {pathname} = urlOf(input)
    if (pathname.endsWith('/keys/device_signing/upload')) {
      const answer = send(input, init)
      // Without an answer the server may have taken them all the same.
      const ended = answer.then(({ok}) => { if (ok) taken++ }, () => { taken++ })
      underWay.add(ended)
      void ended.then(() => underWay.delete(ended))
      return answer
    }
    if (!pathname.endsWith('/keys/query')) return send(input, init)
    for (;;) {
      const before = taken
      const answer = await send(input instanceof Request ? input.clone() : input, init)
      await Promise.all(underWay)
      if (taken === before) return answer
      void answer.body?.cancel()
    }
  }
}

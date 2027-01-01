import {urlOf} from './syncBrake'

const isAsked = (input: RequestInfo | URL, init?: RequestInit) =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')) === 'GET' && urlOf(input).pathname.endsWith('/account_data/m.secret_storage.default_key')

/** Stands between the engine and the network, for its question whether the account has a recovery key. Several can be out at once, and the engine goes by the
 *  answer that comes last. It asks after each change, so the question that was asked last is the one to go by: whatever comes after its answer gets that
 *  one, too.
 *
 *  Nothing is asked again, because making a recovery key waits for some of these, and breaks off if one fails. */
export const answerFromNewest = (send: typeof fetch): typeof fetch => {
  let asked = 0
  let newest: {at: number; text: string; status: number} | null = null
  return async (input, init) => {
    if (!isAsked(input, init)) return send(input, init)
    const at = ++asked
    const answer = await send(input, init)
    if (!answer.ok && answer.status !== 404) return answer // 404: there never was one
    const text = await answer.clone().text().catch(() => null)
    if (text === null) return answer // cut off, and the engine hears that itself
    if (newest && newest.at > at) {
      const {text: body, status} = newest
      return Object.defineProperty(new Response(body, {status, headers: {'Content-Type': 'application/json'}}), 'url', {value: urlOf(input).href}) // the engine crashes without an address
    }
    newest = {at, text, status: answer.status}
    return answer
  }
}

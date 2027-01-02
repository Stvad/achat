import {jsonIn} from './listCopies'
import {urlOf} from './syncBrake'

const isAsked = (input: RequestInfo | URL, init?: RequestInit) =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')) === 'GET' && urlOf(input).pathname.endsWith('/account_data/m.secret_storage.default_key')

/** Whether that's what the server says, and not a failure, an answer that was cut off, or something from a network in between. */
const isSaidByServer = ({ok}: Response, text: string) => {
  const said = jsonIn(text)
  return !!said && (ok || said.errcode === 'M_NOT_FOUND') // there never was one
}

/** Stands between the engine and the network, for its question whether the account has a recovery key. Several can be out at once, and the engine goes by the
 *  answer that comes last. It asks after each change, so the newest question is the one to go by: once that's answered, a late answer to an
 *  older one is replaced by the same.
 *
 *  Nothing is asked again, because making a recovery key waits for some of these, and breaks off if one fails. */
export const answerFromNewest = (send: typeof fetch): typeof fetch => {
  let asked = 0
  let newest: {at: number; text: string; status: number} | null = null
  return async (input, init) => {
    if (!isAsked(input, init)) return send(input, init)
    const at = ++asked
    const answer = await send(input, init)
    const text = await answer.clone().text().catch(() => '')
    if (!isSaidByServer(answer, text)) return answer
    if (newest && newest.at > at) {
      const {text: body, status} = newest
      return Object.defineProperty(new Response(body, {status, headers: {'Content-Type': 'application/json'}}), 'url', {value: urlOf(input).href}) // the engine crashes without an address
    }
    newest = {at, text, status: answer.status}
    return answer
  }
}

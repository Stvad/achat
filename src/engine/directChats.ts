import {urlOf} from './syncBrake'

const LIST = /\/user\/[^/]+\/account_data\/m\.direct$/
type Lists = Record<string, unknown>
const listsIn = (text: string): Lists | null => {
  try {
    const found: unknown = JSON.parse(text)
    return typeof found === 'object' && found !== null && !Array.isArray(found) ? found as Lists : null
  } catch {
    return null
  }
}
const roomsIn = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const together = (there: Lists, own: Lists): Lists =>
  ({...there, ...Object.fromEntries(Object.entries(own).map(([personId, ids]) => [personId, [...new Set([...roomsIn(there[personId]), ...roomsIn(ids)])]]))})

/**
 * Stands between the engine and the network, because of the account's list of direct chats (`m.direct`). When somebody accepts an invitation to
 * one, the engine puts it into the list that it heard last, and writes all of that. Whatever came in between, from another device or from
 * accepting the one before, would be gone, and those chats would be groups. So this reads the server's list right before, and
 * sends that with what the engine adds. If it can't be read, nothing is written, and the engine hears why.
 *
 * So nothing can be taken out this way. achat never does that. Whoever wants to has to let it through here.
 */
export const addToDirectChats = (send: typeof fetch): typeof fetch => async (input, init) => {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  if (method !== 'PUT' || !LIST.test(urlOf(input).pathname)) return send(input, init)
  const request = new Request(input, init)
  const {url, headers, signal} = request
  const own = listsIn(await request.text())
  const found = await send(new Request(url, {headers: {authorization: headers.get('authorization') ?? ''}, signal}))
  const text = await found.clone().text()
  const isNone = found.status === 404 && listsIn(text)?.errcode === 'M_NOT_FOUND'
  if (!found.ok && !isNone) return found
  const there = isNone ? {} : listsIn(text)
  if (!there || !own) return Object.defineProperty(Response.json({errcode: 'M_UNKNOWN', error: 'The list of direct chats makes no sense'}, {status: 502}), 'url', {value: url})
  return send(new Request(url, {method, headers, signal, body: JSON.stringify(together(there, own))}))
}

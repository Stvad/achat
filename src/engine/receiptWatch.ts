import {urlOf} from './syncBrake'

/** Somebody has read further in a room. Whoever this person's own other devices are, they're among them too. */
export interface ReceiptNews {
  roomId: string
  readers: readonly string[]
}

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})

/** What an answer to the engine's sync says of who has read. It's the server's, so anything can be in it. */
const newsIn = (answer: Record<string, unknown>): ReceiptNews[] =>
  Object.entries(fieldsOf(fieldsOf(fieldsOf(answer.extensions).receipts).rooms)).map(([roomId, event]) => {
    const kinds = Object.values(fieldsOf(fieldsOf(event).content)).map(fieldsOf)
    return {roomId, readers: [...new Set(kinds.flatMap(kind => Object.keys(fieldsOf(kind['m.read']))))]}
  }).filter(({readers}) => readers.length > 0)

/**
 * Stands between the engine and the network, because the engine stores who has read what in every room, but tells of it only where a list of
 * messages is open. `tell` is called once the engine has worked through the answer, which is when it asks from the position that this one brought.
 */
export const watchReceipts = (send: typeof fetch, tell: (news: readonly ReceiptNews[]) => void): typeof fetch => {
  /** By the position that came with it. */
  const waiting = new Map<string, readonly ReceiptNews[]>()
  let last = ''
  const note = async (response: Response) => {
    const text = await response.text()
    if (!text.includes('"m.read"')) return
    const answer = fieldsOf(JSON.parse(text))
    const news = newsIn(answer)
    if (!news.length || typeof answer.pos !== 'string') return
    if (answer.pos === last) tell(news)
    else waiting.set(answer.pos, news)
  }
  return async (input, init) => {
    const {pathname, searchParams} = urlOf(input)
    if (!pathname.endsWith('/sync')) return send(input, init)
    const position = searchParams.get('pos') ?? ''
    if (position) last = position
    const news = waiting.get(position)
    if (news) {
      waiting.delete(position)
      tell(news)
    } else if (!position) waiting.clear() // it begins anew, and the server says all of it again
    const response = await send(input, init)
    // Not waited for: `brakeSyncs` watches how the answer comes in.
    if (response.ok) note(response.clone()).catch(() => {}) // it broke off, or the engine has given it up
    return response
  }
}

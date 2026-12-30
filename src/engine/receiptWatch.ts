import {urlOf} from './syncBrake'

/** Somebody has read a room, or a thread, up to here. This person's own devices say so too. */
export interface ReceiptNews {
  roomId: string
  personId: string
  eventId: string
  /** When they did, by the server's clock. */
  at: number | null
  /** Null for all that's not in a thread, and what's from an app that knows none. */
  threadId: string | null
  /** From an app that knows no threads. Somebody can have one of these and one of the others for the same room, at different places. */
  isForAll: boolean
}

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})

/** What an answer to the engine's sync says of who has read. It's the server's, so anything can be in it. */
const newsIn = (answer: Record<string, unknown>): ReceiptNews[] =>
  Object.entries(fieldsOf(fieldsOf(fieldsOf(answer.extensions).receipts).rooms)).flatMap(([roomId, event]) =>
    Object.entries(fieldsOf(fieldsOf(event).content)).flatMap(([eventId, kinds]) =>
      Object.entries(fieldsOf(fieldsOf(kinds)['m.read'])).map(([personId, given]) => {
        const {ts, thread_id: thread} = fieldsOf(given)
        return {roomId, personId, eventId, at: typeof ts === 'number' ? ts : null, threadId: typeof thread === 'string' && thread !== 'main' ? thread : null, isForAll: typeof thread !== 'string'}
      })))

/** The engine can give an answer up, and there's another sync for keys. So not all are asked for. */
const MOST_WAITING = 5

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
    if (waiting.size > MOST_WAITING) waiting.delete(waiting.keys().next().value!)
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
    }
    const response = await send(input, init)
    // Not waited for: `brakeSyncs` watches how the answer comes in.
    if (response.ok) note(response.clone()).catch(() => {}) // it broke off, or the engine has given it up
    return response
  }
}

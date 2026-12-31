import type {ChatApi} from './api'
import {fields, sourceOf, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {threadIn} from './lockedReplies'
import type {ReadUpTo} from './reading'
import type {ThreadNews} from './threadNews'

/** So long an answer about a message counts. After that it can have been deleted, or the server be there again. */
const COUNTS_MS = 10_000
const AT_ONCE = 3
const ANSWER_MS = 20_000

/** In which thread a message is, and when it was sent. Null for one that nobody has to have read in a thread. */
type Place = {threadId: string; at: number} | null

/**
 * Whether messages were read that are in threads. Unlike `news`, this doesn't take one for read of which achat knows nothing, as after a start: the
 * engine learns of what's new there one message at a time.
 */
export const createReadInThreads = ({engine}: ChatCore, news: Pick<ThreadNews, 'replyOf' | 'comesAfter'>, readHere: (roomId: string, threadId: string) => ReadUpTo | undefined): ChatApi['threads']['areRead'] => {
  const inLine = fewAtOnce(AT_ONCE, ANSWER_MS)
  const asked = new Map<string, Promise<Place>>()
  const ask = async (roomId: string, eventId: string): Promise<Place> => {
    const source = await inLine(() => sourceOf(engine, roomId, eventId))
    const content = fields(source.content) // empty if it was deleted
    const threadId = threadIn(content)
    return threadId === null || content.msgtype === 'm.notice' ? null : {threadId, at: Number(source.origin_server_ts) || Infinity}
  }
  const placeOf = (roomId: string, eventId: string): Promise<Place> | Place => {
    const known = news.replyOf(roomId, eventId)
    if (known) return known.inPassing && !known.notifying ? null : known
    if (!asked.has(eventId)) {
      const place = ask(roomId, eventId)
      const forgetLater = () => void setTimeout(() => asked.delete(eventId), COUNTS_MS)
      place.then(forgetLater, forgetLater) // not before that, or it would be asked twice at once
      asked.set(eventId, place)
    }
    return asked.get(eventId)!
  }
  const isRead = async (roomId: string, eventId: string): Promise<boolean> => {
    const place = await placeOf(roomId, eventId)
    if (!place) return true
    const {threadId, at} = place
    const {threads: [answer]} = await engine.rpc.timeline.unreadDiagnostics({room_id: roomId, thread_roots: [threadId]})
    // Its time is that of the message, not of the reading.
    const upTo = [{eventId: answer?.receipt_event_id ?? null, at: answer?.receipt_timestamp ?? null}, readHere(roomId, threadId)]
    return upTo.some(one => one?.eventId && (one.eventId === eventId || news.comesAfter(one, {eventId, at})))
  }
  return async (roomId, eventIds) => {
    // The newest first, which is most likely the one that's left.
    for (const eventId of eventIds.toReversed()) if (!await isRead(roomId, eventId)) return false
    return true
  }
}

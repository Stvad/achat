import type {ChatApi} from './api'
import {fields, isRefused, sourceOf, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {threadIn} from './lockedReplies'
import type {ReadUpTo} from './reading'
import type {ThreadNews} from './threadNews'

/** So long the engine has to tell of a message by itself. It asks the server about each new one anyway. */
const UNTIL_ASKED_MS = 2500
/** And so long nobody asks again after that failed. */
const AGAIN_MS = 10_000
const AT_ONCE = 3
const ANSWER_MS = 20_000

/** In which thread a message is, and when it was sent. Null for one that nobody has to have read in a thread. */
type Place = {threadId: string; at: number} | null

/**
 * Whether messages were read that are in threads. Unlike `news`, this doesn't take one for read of which achat knows nothing, as after a start: the
 * engine learns of what's new there one message at a time. It never waits for the server: notifications ask this with each change of a room.
 */
export const createReadInThreads = ({engine}: ChatCore, news: Pick<ThreadNews, 'replyOf' | 'comesAfter' | 'isCountedAsRead'>, readHere: (roomId: string, threadId: string) => ReadUpTo | undefined): ChatApi['threads']['areRead'] => {
  const inLine = fewAtOnce(AT_ONCE, ANSWER_MS)
  /** By message, for good: neither changes. One that's deleted later is one that the engine knew, or it can wait until its thread is read. */
  const found = new Map<string, Place>()
  /** By message, when to ask the server. Never while it's being asked. */
  const askAt = new Map<string, number>()
  const ask = (roomId: string, eventId: string) => {
    askAt.set(eventId, Infinity)
    inLine(() => sourceOf(engine, roomId, eventId)).then(source => {
      const content = fields(source.content) // empty if it was deleted
      const threadId = threadIn(content)
      found.set(eventId, threadId === null || content.msgtype === 'm.notice' ? null : {threadId, at: Number(source.origin_server_ts) || Infinity})
      askAt.delete(eventId)
    }).catch(error => {
      if (isRefused(error)) found.set(eventId, null) // nobody can read it any more
      else askAt.set(eventId, Date.now() + AGAIN_MS)
    })
  }
  const placeOf = (roomId: string, eventId: string): Place | undefined => {
    const known = news.replyOf(roomId, eventId)
    if (known) return known.inPassing && !known.notifying ? null : known
    const place = found.get(eventId)
    if (place !== undefined) return place
    const at = askAt.get(eventId)
    if (at === undefined) askAt.set(eventId, Date.now() + UNTIL_ASKED_MS)
    else if (Date.now() >= at) ask(roomId, eventId)
  }
  /** False also if one of them isn't known. */
  const wereRead = async (roomId: string, eventIds: readonly string[]): Promise<boolean> => {
    const all = eventIds.map(eventId => ({eventId, place: placeOf(roomId, eventId)}))
    if (all.some(({place}) => place === undefined)) return false
    const inThreads = all.flatMap(({eventId, place}) => (place ? [{eventId, ...place}] : []))
    if (!inThreads.length) return true
    const {threads} = await engine.rpc.timeline.unreadDiagnostics({room_id: roomId, thread_roots: [...new Set(inThreads.map(({threadId}) => threadId))]})
    return inThreads.every(({eventId, threadId, at}) => {
      const {receipt_event_id: receipt = null, receipt_timestamp: readAt = null} = threads.find(({root_event_id: root}) => root === threadId) ?? {}
      // The time is that of the message that was read, not of the reading.
      const upTo = [{eventId: receipt, at: readAt}, readHere(roomId, threadId)]
      return upTo.some(one => one?.eventId && (one.eventId === eventId || news.comesAfter(one, {eventId, at}))) || (receipt !== null && news.isCountedAsRead(roomId, eventId))
    })
  }
  return async (roomId, eventIds) => {
    // The newest by itself first. If that one is left, nobody has to know about the others.
    const [newest, ...others] = eventIds.toReversed()
    return newest === undefined || (await wereRead(roomId, [newest]) && await wereRead(roomId, others))
  }
}

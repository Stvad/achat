import {EngineError} from '@/engine/engine'
import type {TimelineReadDiagnostics} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {fields, isRefused, sourceOf, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {threadIn} from './lockedReplies'
import {isFarAhead, type ReadUpTo} from './reading'
import type {ThreadNews} from './threadNews'
import {placeOf} from './timeline'

/** So long the engine has to tell of a message in a thread by itself. It asks the server about each new one anyway. And so long its answer counts on
 *  how far somebody has read: for a message that it doesn't have, it asks the server each time. */
const ENOUGH_MS = 2500
/** So long nobody asks again after that failed. */
const AGAIN_MS = 10_000
/** One that's still left by then may have been deleted since. */
const LOOK_AGAIN_MS = 5 * 60_000
/** Pushes can overtake each other, but not by far. Whoever has read that many of the last ones to come has read those before them. */
const LAST_ONES = 5
const AT_ONCE = 3
const ANSWER_MS = 20_000

interface Known {
  threadId: string | null
  /** When it was sent. 0 if nobody can say. */
  at: number
  /** Such as one that was deleted. */
  needsNobody: boolean
}

/**
 * Whether the messages of a notification were read, for certain: what's taken down doesn't come back. achat's own numbers can't tell. After a start the
 * engine learns of what's new in threads one message at a time, and it counts what's new in a room by what it has loaded, so both begin too low.
 *
 * It goes by how far somebody has read, by the server's word or here. It's asked with each change of a room, so it asks the server beside that and not
 * for each: what isn't known yet counts as not read.
 */
export const createProvenRead = ({engine}: ChatCore, news: Pick<ThreadNews, 'replyOf' | 'comesAfter'>, readHere: (roomId: string, threadId: string | null) => ReadUpTo | undefined): ChatApi['notifications']['areRead'] => {
  const inLine = fewAtOnce(AT_ONCE, ANSWER_MS)
  const found = new Map<string, Known>()
  /** By message, when to ask the server. Never while it's being asked. */
  const askAt = new Map<string, number>()
  /** The server wants to be left alone until then. */
  let quietUntil = 0
  const ask = (roomId: string, eventId: string) => {
    askAt.set(eventId, Infinity)
    inLine(() => sourceOf(engine, roomId, eventId)).then(source => {
      const [content, relations] = [fields(source.content), fields(fields(source.unsigned)['m.relations'])]
      const threadId = threadIn(content)
      // Said in passing by a program (`isInPassing` in message.ts), unless it has made an answer of it since.
      const isInPassing = threadId !== null && content.msgtype === 'm.notice' && !relations['m.replace']
      found.set(eventId, {threadId, at: Number(source.origin_server_ts) || 0, needsNobody: isInPassing || !Object.keys(content).length})
      askAt.set(eventId, Date.now() + LOOK_AGAIN_MS)
    }).catch(error => {
      if (error instanceof EngineError && error.retryAfterMs) quietUntil = Date.now() + error.retryAfterMs
      if (isRefused(error)) found.set(eventId, {threadId: null, at: 0, needsNobody: true}) // nobody can read it any more
      else askAt.set(eventId, Date.now() + AGAIN_MS)
    })
  }
  const lookUp = (roomId: string, eventId: string, waitMs = 0): Known | undefined => {
    const reply = news.replyOf(roomId, eventId)
    if (reply) return {...reply, needsNobody: !!reply.inPassing}
    const at = askAt.get(eventId) ?? Date.now() + waitMs
    askAt.set(eventId, at)
    if (Date.now() >= Math.max(at, quietUntil)) ask(roomId, eventId)
    return found.get(eventId)
  }
  /** How far somebody has read in one place. One question at a time, however many want to know. */
  const positions = new Map<string, Promise<TimelineReadDiagnostics | undefined>>()
  const positionIn = (roomId: string, threadId: string | null) => {
    const place = placeOf(roomId, threadId)
    const asked = positions.get(place) ?? engine.rpc.timeline.unreadDiagnostics({room_id: roomId, thread_roots: threadId === null ? [] : [threadId]})
      .then(({main, threads}) => (threadId === null ? main : threads.find(({root_event_id: root}) => root === threadId)))
      .finally(() => setTimeout(() => positions.delete(place), ENOUGH_MS))
    positions.set(place, asked)
    return asked
  }

  /** In one place: a thread, or the room without its threads. */
  const areReadIn = async (roomId: string, threadId: string | null, eventIds: readonly string[]): Promise<boolean> => {
    const there = await positionIn(roomId, threadId)
    const [receipt, here] = [there?.receipt_event_id, readHere(roomId, threadId)]
    const isBehind = (eventId: string, at: number) => {
      // The clock of another server can be behind, or a bridge be late. What the engine counts goes by the order they came in, once it knows of this one.
      // In a room, that can also be a reaction, and it doesn't say what it knows.
      const isTimeUnsure = threadId !== null && (there?.notifying !== 0 || !news.replyOf(roomId, eventId))
      // Not by the engine's own time of what was read: if it can't load that, it says when somebody read it.
      const upTo = [receipt && {eventId: receipt, at: lookUp(roomId, receipt)?.at ?? 0}, here?.eventId && {eventId: here.eventId, at: here.at ?? 0}].filter(one => !!one)
      return upTo.some(one => news.comesAfter({...one, at: isTimeUnsure || isFarAhead(one.at) ? 0 : one.at}, {eventId, at: at || Infinity})
        || (at > 0 && one.at === at && eventIds.indexOf(one.eventId) > eventIds.indexOf(eventId))) // some bridges only have whole seconds
    }
    let [left, areKnown] = [LAST_ONES, true]
    for (const eventId of eventIds.toReversed()) {
      if (!left) break
      if (![receipt, here?.eventId].includes(eventId)) {
        const known = lookUp(roomId, eventId, threadId === null ? 0 : ENOUGH_MS)
        if (known?.needsNobody) continue
        if (known && !isBehind(eventId, known.at)) return false
        if (!known && eventId === eventIds.at(-1)) return false // nobody has to know about the others if this one is left
        areKnown &&= !!known
      }
      left--
    }
    return areKnown
  }

  return async ({roomId, threadId, eventIds}) => {
    if (!eventIds.length) return false
    if (threadId !== undefined) return areReadIn(roomId, threadId, eventIds)
    // It can be about several places. If the newest is left, nobody has to know about the others.
    const newest = lookUp(roomId, eventIds.at(-1)!)
    if (!newest || !(newest.needsNobody || await areReadIn(roomId, newest.threadId, eventIds.slice(-1)))) return false
    const all = eventIds.map(eventId => ({eventId, known: lookUp(roomId, eventId)}))
    if (all.some(({known}) => !known)) return false
    const byPlace = Map.groupBy(all.filter(({known}) => !known!.needsNobody), ({known}) => known!.threadId)
    return (await Promise.all([...byPlace].map(([place, these]) => areReadIn(roomId, place, these.map(({eventId}) => eventId))))).every(is => is)
  }
}

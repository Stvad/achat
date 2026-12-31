import type {ChatApi} from './api'
import {fields, isRefused, sourceOf, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {threadIn} from './lockedReplies'
import {isFarAhead, type ReadUpTo} from './reading'
import type {ThreadNews} from './threadNews'

/** So long the engine has to tell of a message in a thread by itself. It asks the server about each new one anyway. */
const UNTIL_ASKED_MS = 2500
/** And so long nobody asks again after that failed. */
const AGAIN_MS = 10_000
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
 * It goes by how far somebody has read, by the server's word or here. And it never waits for the server, because it's asked with each change of a room.
 */
export const createProvenRead = ({engine}: ChatCore, news: Pick<ThreadNews, 'replyOf' | 'comesAfter'>, readHere: (roomId: string, threadId: string | null) => ReadUpTo | undefined): ChatApi['notifications']['areRead'] => {
  const inLine = fewAtOnce(AT_ONCE, ANSWER_MS)
  /** By message, for good. One that's deleted later is one that the engine knew, or it can wait until more was read. */
  const found = new Map<string, Known>()
  /** By message, when to ask the server. Never while it's being asked. */
  const askAt = new Map<string, number>()
  const ask = (roomId: string, eventId: string) => {
    askAt.set(eventId, Infinity)
    inLine(() => sourceOf(engine, roomId, eventId)).then(source => {
      const [content, relations] = [fields(source.content), fields(fields(source.unsigned)['m.relations'])]
      const threadId = threadIn(content)
      // Said in passing by a program (`isInPassing` in message.ts), unless it has made an answer of it since.
      const isInPassing = threadId !== null && content.msgtype === 'm.notice' && !relations['m.replace']
      found.set(eventId, {threadId, at: Number(source.origin_server_ts) || 0, needsNobody: isInPassing || !Object.keys(content).length})
      askAt.delete(eventId)
    }).catch(error => {
      if (isRefused(error)) found.set(eventId, {threadId: null, at: 0, needsNobody: true}) // nobody can read it any more
      else askAt.set(eventId, Date.now() + AGAIN_MS)
    })
  }
  const lookUp = (roomId: string, eventId: string, waitMs = 0): Known | undefined => {
    const reply = news.replyOf(roomId, eventId)
    if (reply) return {...reply, needsNobody: !!reply.inPassing && !reply.notifying}
    const known = found.get(eventId)
    if (known) return known
    const at = askAt.get(eventId) ?? Date.now() + waitMs
    askAt.set(eventId, at)
    if (Date.now() >= at) ask(roomId, eventId)
  }

  /** In one place: a thread, or the room without its threads. */
  const areReadIn = async (roomId: string, threadId: string | null, eventIds: readonly string[]): Promise<boolean> => {
    const {main, threads} = await engine.rpc.timeline.unreadDiagnostics({room_id: roomId, thread_roots: threadId === null ? [] : [threadId]})
    const there = threadId === null ? main : threads.find(({root_event_id: root}) => root === threadId)
    const [receipt, here] = [there?.receipt_event_id, readHere(roomId, threadId)]
    /** What the engine counts goes by the order they came in, and is never too much. In a room it can also be a reaction. */
    const isTimeWrong = threadId !== null && there?.notifying !== 0
    const isBehind = (eventId: string, at: number) => {
      // Not by the engine's own time of what was read: if it can't load that, it says when somebody read it.
      const upTo = [receipt && {eventId: receipt, at: lookUp(roomId, receipt)?.at ?? 0}, here?.eventId && {eventId: here.eventId, at: here.at ?? 0}].filter(one => !!one)
      return upTo.some(one => news.comesAfter({...one, at: isTimeWrong || isFarAhead(one.at) ? 0 : one.at}, {eventId, at: at || Infinity}))
    }
    let [left, areKnown] = [LAST_ONES, true]
    for (const eventId of eventIds.toReversed()) {
      if (!left) break
      if (![receipt, here?.eventId].includes(eventId)) {
        const known = lookUp(roomId, eventId, threadId === null ? 0 : UNTIL_ASKED_MS)
        if (known?.needsNobody) continue
        if (known && !isBehind(eventId, known.at)) return false
        areKnown &&= !!known
        if (!known && left === LAST_ONES) return false // nobody has to know about the others if this one is left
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

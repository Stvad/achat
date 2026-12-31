import {EngineError} from '@/engine/engine'
import type {InboxItemView, ThreadReadDiagnostics, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {sentAt, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {isInPassing, isLocked, isMessage, repliesTo} from './message'
import type {ReadUpTo} from './reading'

/** What others wrote in a thread that hasn't been read. */
export interface News {
  unread: number
  /** Of those, the ones this person wants to be told about, as `RoomSummary.unread` counts them. */
  notifying: number
  mentions: number
  /** Some of `unread` may be said in passing, which isn't new, and nothing here can tell yet. */
  mayBeFewer: boolean
}
const NONE: News = {unread: 0, notifying: 0, mentions: 0, mayBeFewer: false}

/** A message in a thread. */
interface Reply {
  threadId: string
  eventId: string
  at: number
  notifying: boolean
  mention: boolean
  /** Said in passing by a program (`m.notice`), such as each step of what @Claude does. Nobody has to have read it, so it isn't new. Null
   *  if nobody says. */
  inPassing: boolean | null
  /** An extension may have sent it by itself, which nobody has to have read the thread for. So it says only that the thread is there. */
  mine: boolean
}

const SINCE_KEY = 'achat.threads'
interface Beginnings {deviceId: string; at: number; rooms: Record<string, number>}
const readBeginnings = (deviceId: string): Beginnings => {
  try {
    const saved = JSON.parse(localStorage.getItem(SINCE_KEY) ?? '{}') as Partial<Beginnings>
    if (saved.deviceId === deviceId && typeof saved.at === 'number') return {deviceId, at: saved.at, rooms: saved.rooms ?? {}}
  } catch { /* as if there were none */ }
  return {deviceId, at: Date.now(), rooms: {}}
}

/** When reading begins in the threads of a room that the server knows nothing about. It's a guess, and can be too late,
 *  while the server can't say when what was read last in the room was sent. */
export type ThreadsSince = (roomId: string, lastRead: string | null) => Promise<{at: number; isGuess: boolean}>
/**
 * The server says how far you've read a thread only once you've opened it or written in it. In any other,
 * what came after this is new: after this device began to show threads apart from their rooms, or signed in,
 * or after what was last read in the room by then. Reading the room later can't stand for reading a thread,
 * because the room doesn't show what's in it, and without a beginning every old thread would be new.
 */
export const createThreadsSince = ({engine}: ChatCore, deviceId: string): ThreadsSince => {
  const beginnings = readBeginnings(deviceId)
  const save = () => {
    try {
      localStorage.setItem(SINCE_KEY, JSON.stringify(beginnings))
    } catch (error) {
      console.warn('Where reading in threads begins isn’t saved', error)
    }
  }
  save()
  /** Rooms where it couldn't say: how often in a row, and how many times it isn't asked before it is again. */
  const unknown = new Map<string, {failures: number; skip: number}>()
  return async (roomId, lastRead) => {
    const {at, rooms} = beginnings
    if (rooms[roomId] !== undefined || lastRead === null) return {at: rooms[roomId] ?? at, isGuess: false}
    const {failures, skip} = unknown.get(roomId) ?? {failures: 0, skip: 0}
    if (skip > 0) {
      unknown.set(roomId, {failures, skip: skip - 1})
      return {at, isGuess: true}
    }
    const readAt = await sentAt(engine, roomId, lastRead).catch(() => null)
    if (readAt === null) {
      unknown.set(roomId, {failures: failures + 1, skip: Math.min(2 ** failures - 1, LONGEST_WAIT)})
      return {at, isGuess: true}
    }
    unknown.delete(roomId)
    rooms[roomId] = Math.min(at, readAt || at)
    save()
    return {at: rooms[roomId], isGuess: false}
  }
}

const MOST_NOTIFIED = 500
const RECOUNT_MS = 10_000
/** Five minutes, in recounts. */
const LONGEST_WAIT = 30
const LISTS_AT_ONCE = 3
const LIST_MS = 30_000

const fromInbox = ({thread_root, event_id, ts, highlight}: InboxItemView): Reply[] =>
  thread_root === null ? [] : [{threadId: thread_root, eventId: event_id, at: ts, notifying: true, mention: highlight, inPassing: false, mine: false}]
const fromItem = (item: TimelineItemView): Reply[] => {
  const threadId = repliesTo(item)
  return threadId === null || item.event_id === null || item.is_own || !isMessage(item) ? [] : [{threadId, eventId: item.event_id, at: item.timestamp, notifying: false, mention: false, inPassing: item.content.kind === 'unable_to_decrypt' ? null : isInPassing(item), mine: false}]
}

/** Whether a room has loaded all of a thread that came after something, and all of it can be read. */
const hasAllAfter = (items: readonly TimelineItemView[], threadId: string, {eventId, at}: ReadUpTo): boolean => {
  const read = eventId === null ? -1 : items.findLastIndex(({event_id}) => event_id === eventId)
  const oldest = items.find(({event_id}) => event_id !== null)
  // The time only where there's nothing else to go by, because the clocks of two servers can disagree.
  const goesBack = read >= 0 || items.some(({event_id}) => event_id === threadId) || (eventId === null && !!oldest && oldest.timestamp <= (at ?? 0))
  return goesBack && !items.some((item, i) => isLocked(item) && (read >= 0 ? i > read : item.timestamp > (at ?? 0)))
}

const fromSummary = (me: string) => ({event_id: threadId, thread_summary: summary}: TimelineItemView): Reply[] =>
  threadId === null || !summary?.latest_event_id || !summary.latest_timestamp ? [] : [{threadId, eventId: summary.latest_event_id, at: summary.latest_timestamp, notifying: false, mention: false, inPassing: null, mine: summary.latest_sender === me}]

type Known = Map<string, Reply>
const byId = (replies: readonly Reply[]): Known => new Map(replies.map(reply => [reply.eventId, reply]))
const sameKeys = (one: Known, other: Known) => one.size === other.size && [...one.keys()].every(id => other.has(id))

/**
 * Counts what's new in threads, for the room list and for each thread. The engine's counts for a room leave
 * threads out, and it counts in a thread only once the server knows how far you've read there.
 */
export const createThreadNews = (core: ChatCore, {since, itemsIn, readHere, tellAgain, wasHeard, saidLast, changed}: {
  since: ThreadsSince
  /** What a room has loaded at this moment, without gaps up to the newest message. Nothing if it isn't open. */
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  readHere: (roomId: string, threadId: string) => ReadUpTo | undefined
  /** Called now and then, for what the server couldn't be told. */
  tellAgain: () => void
  /** The server knows that a thread was read as far as here, or further. */
  wasHeard: (roomId: string, threadId: string) => void
  /** The last message of a room, without what a program said in passing. */
  saidLast: (roomId: string) => string | null
  changed: (roomId: string) => void
}) => {
  const {timeline, notifications} = core.engine.rpc
  /** By room: what the engine would notify about, what was loaded at some time, and by thread the last one the server listed. */
  const [notified, loaded, listed] = [new Map<string, Known>(), new Map<string, Known>(), new Map<string, Known>()]
  const deleted = new Set<string>()
  const news = new Map<string, ReadonlyMap<string, News>>()
  /** The replies that this counted, kept because the server's list names only the newest of each thread. */
  const counted = new Map<string, Known>()
  /** For rooms that aren't open: what had been said last when the server was asked for the newest reply of each thread. */
  const lookedAt = new Map<string, string | null>()
  const busy = new Map<string, {again: boolean}>()
  /** Rooms to count once more in a while, because the engine may not have known everything yet. */
  const unsure = new Set<string>()
  /** Rooms where counting failed. */
  const uncounted = new Set<string>()
  /** What was last said of a room's newest message. More can be known of it later although no count changes. */
  const told = new Map<string, {room: RoomSummary; newest: string | null; isNew: boolean}>()
  /** The last that was read in a room itself, as far as the engine knew when it was counted. */
  const lastRead = new Map<string, string | null>()
  /** Up to where threads were read at some time, here or elsewhere, by what the server has heard. */
  const wereRead = new Set<string>()
  let stopped = false
  let hasInbox = false
  let someoneWaits = false

  /** In this order, because only the engine's own list says what to notify about. */
  const repliesIn = (roomId: string): Reply[] =>
    [...byId([listed, loaded, notified].flatMap(known => [...(known.get(roomId)?.values() ?? [])])).values()].filter(({eventId}) => !deleted.has(eventId))

  /** Higher for what comes later in its room, for all that was loaded at some time. */
  const places = new Map<string, number>()
  let nextPlace = 0
  const isPlacedAfter = (one: string, other: string) => (places.get(one) ?? -1) > (places.get(other) ?? Infinity)
  /** Goes by the time only for what wasn't loaded, because the clocks of two servers can disagree. */
  const comesAfter = (one: ReadUpTo, other: ReadUpTo): boolean => {
    const [place, before] = [one, other].map(({eventId}) => places.get(eventId ?? ''))
    return place !== undefined && before !== undefined ? place > before : (one.at ?? 0) > (other.at ?? 0)
  }

  /** Without what was read and what's known to come before that. If a clock is ahead, one of those can go on looking like the last. */
  const notRead = (replies: Reply[]): Reply[] => {
    const readUpTo = Math.max(-1, ...replies.map(({eventId}) => (wereRead.has(eventId) ? places.get(eventId) ?? -1 : -1)))
    return replies.filter(({eventId}) => !wereRead.has(eventId) && (places.get(eventId) ?? Infinity) > readUpTo)
  }
  const mayBeLast = (replies: Reply[], here: ReadUpTo | undefined): Reply[] => {
    const left = notRead(replies)
    if (left.length) return left
    // The server may not have heard of what was read here, so that one again.
    const known = replies.filter(({eventId}) => eventId === here?.eventId || places.has(eventId))
    return known.length ? known : replies
  }

  /** How many are new after what was read last. The engine also counts what's said in passing, and after a gap in syncing
   *  only the newest ones. So that can't be taken off its number: what's loaded is counted, if nothing is missing there. */
  const unreadIn = (roomId: string, {root_event_id: threadId, receipt_event_id: receipt, unread, notifying}: ThreadReadDiagnostics, items: readonly TimelineItemView[]): Pick<News, 'unread' | 'mayBeFewer'> => {
    const read = items.findLastIndex(({event_id}) => event_id === receipt)
    const after = items.slice(read + 1)
    const later = after.flatMap(fromItem).filter(reply => reply.threadId === threadId)
    if (read < 0 || later.length < unread || after.some(isLocked)) {
      // What was read can be a reaction, which nothing here shows.
      const isSaidByPeople = items.some(({event_id}) => event_id === threadId) && later.length >= unread && later.every(({inPassing}) => inPassing === false)
      // What's said in passing doesn't notify, but whatever can't be decrypted does.
      return {unread, mayBeFewer: (unread > notifying && !isSaidByPeople) || after.some(isLocked)}
    }
    return {
      unread: later.some(({inPassing}) => inPassing) ? Math.max(later.filter(({eventId, inPassing}) => !inPassing || notified.get(roomId)?.has(eventId)).length, notifying) : unread,
      mayBeFewer: later.some(({inPassing}) => inPassing === null),
    }
  }

  /** Only the server's list tells of it. The engine may not have heard of it yet. */
  const isOnlyListed = (roomId: string, {eventId}: Reply) => !loaded.get(roomId)?.has(eventId) && !notified.get(roomId)?.has(eventId)

  const count = async (roomId: string): Promise<{news: ReadonlyMap<string, News>; included: Known}> => {
    const known = repliesIn(roomId)
    const byThread = Map.groupBy(known, ({threadId}) => threadId)
    const included = byId(known)
    if (!byThread.size) return {news: new Map(), included}
    const {main, threads} = await timeline.unreadDiagnostics({room_id: roomId, thread_roots: [...byThread.keys()]})
    lastRead.set(roomId, main.receipt_event_id)
    const {at: beginning, isGuess} = await since(roomId, main.receipt_event_id)
    if (isGuess) unsure.add(roomId)
    const result = new Map([...byThread].flatMap(([threadId, replies]) => {
      const answer = threads.find(({root_event_id}) => root_event_id === threadId)
      const receipt = answer?.receipt_event_id ?? null
      const here = readHere(roomId, threadId)
      if (here && receipt !== null && (receipt === here.eventId || isPlacedAfter(receipt, here.eventId!))) wasHeard(roomId, threadId)
      ;[receipt, here?.told === 'yes' && here.eventId].forEach(id => id && wereRead.add(id))
      // Where the engine counts, its number is what people see. If it has as many without the listed one, that isn't among them.
      // If not, it's taken for the missing one. It can be another, while the engine hasn't heard of the newest yet, but without
      // this a thread whose last reply doesn't notify would stay new.
      if (receipt !== null) {
        const [read, left] = [{eventId: receipt, at: answer?.receipt_timestamp ?? null}, notRead(replies)]
        const isPlaced = ({eventId}: Reply) => places.has(eventId) && places.has(receipt)
        const isListed = replies.find(reply => isOnlyListed(roomId, reply))
        const others = replies.filter(reply => reply !== isListed && comesAfter(reply, read) && (isPlaced(reply) || left.includes(reply)))
        if (isListed && others.length >= (answer?.unread ?? 0)) included.delete(isListed.eventId)
      }
      const items = itemsIn(roomId)
      const unreadable = new Set(items.flatMap(({event_id, content}) => (content.kind === 'unable_to_decrypt' ? [event_id] : [])))
      const tally = (after: ReadUpTo): News => {
        // Further back there can be a reply that we don't know of. A mark too many is better than none for that.
        const isAllLoaded = hasAllAfter(items, threadId, after)
        // What's from before the beginning stays old, also if it turns out to come after what was read here.
        const later = replies.filter(reply => !reply.mine && reply.eventId !== after.eventId && comesAfter(reply, after) && (receipt !== null || reply.at > beginning) && !(isAllLoaded && reply.inPassing))
        return {unread: later.length, mayBeFewer: later.some(({eventId, inPassing}) => inPassing !== false || unreadable.has(eventId)), notifying: later.filter(({notifying}) => notifying).length, mentions: later.filter(({mention}) => mention).length}
      }
      const counted: News = answer && receipt !== null ? {...unreadIn(roomId, answer, items), notifying: answer.notifying, mentions: answer.highlight} : tally({eventId: null, at: beginning})
      // The server's answer to what was read here takes a while. After that, only the engine knows the order: a time can be wrong.
      const isAnswered = here?.at == null || receipt === here.eventId || comesAfter({eventId: receipt, at: answer?.receipt_timestamp ?? null}, here)
      if (!isAnswered) unsure.add(roomId)
      const left = isAnswered ? counted : tally(here)
      const result = {unread: Math.min(counted.unread, left.unread), notifying: Math.min(counted.notifying, left.notifying), mentions: Math.min(counted.mentions, left.mentions), mayBeFewer: left.mayBeFewer}
      return result.unread > 0 ? [[threadId, result] as const] : []
    }))
    // Only an open room tells of replies that don't notify. The engine counts them, but doesn't say which they are, and then
    // nothing could be marked as read that comes after what was read. Nor would it show as new, if the engine never hears of what was
    // read here: it goes on counting that.
    const last = saidLast(roomId)
    const mayHaveMore = result.size > 0 || threads.some(({root_event_id: threadId, unread}) => unread > 0 && readHere(roomId, threadId))
    if (mayHaveMore && !itemsIn(roomId).length && lookedAt.get(roomId) !== last) {
      lookedAt.set(roomId, last)
      lookInTurn(roomId)
    }
    return {news: result, included}
  }

  const settled = () => hasInbox && !busy.size && !uncounted.size
  const tellIfSettled = () => {
    if (stopped || !someoneWaits || !settled()) return
    someoneWaits = false
    void core.changed()
  }

  const refresh = (roomId: string): void => {
    if (stopped) return
    const running = busy.get(roomId)
    if (running) return void (running.again = true)
    const mine = {again: false}
    busy.set(roomId, mine)
    void count(roomId).then(({news: result, included}) => {
      uncounted.delete(roomId)
      counted.set(roomId, included)
      const last = told.get(roomId)
      const isTrue = !last || isNewReply(last.room, last.newest) === last.isNew
      if (stopped || (isTrue && JSON.stringify([...result]) === JSON.stringify([...(news.get(roomId) ?? [])]))) return
      news.set(roomId, result)
      changed(roomId)
    }).catch(error => {
      unsure.add(roomId)
      uncounted.add(roomId)
      console.warn('Couldn’t count what’s new in threads', error)
    }).finally(() => {
      busy.delete(roomId)
      if (mine.again) refresh(roomId)
      tellIfSettled()
    })
  }

  const learnt = (roomId: string) => {
    unsure.add(roomId)
    refresh(roomId)
  }
  const learnListed = (roomId: string, roots: readonly TimelineItemView[], areAll: boolean) => {
    const before = listed.get(roomId) ?? new Map<string, Reply>()
    // The server leaves out a thread once all its replies are deleted.
    const after = new Map(areAll ? [] : before)
    // The last one may have been deleted, or be your own now.
    for (const root of roots) {
      after.delete(root.event_id ?? '')
      fromSummary(core.userId)(root).forEach(reply => after.set(reply.threadId, reply))
    }
    listed.set(roomId, after)
    if (!sameKeys(byId([...before.values()]), byId([...after.values()]))) learnt(roomId)
  }

  /** Rooms whose threads the server couldn't list: how often in a row, and after how many recounts it's asked again. Some servers never can. */
  const unlisted = new Map<string, {failures: number; wait: number}>()
  const withinLimit = fewAtOnce(Infinity, LIST_MS)
  const lookFurther = (roomId: string, failures = 0): Promise<void> => withinLimit(async () => {
    const {roots, next_batch: next} = await timeline.listThreads({room_id: roomId, from: null})
    learnListed(roomId, roots, next === null) // also when it comes after it was given up
  }).catch(error => {
    if (error instanceof EngineError && error.retryAfterMs) quietUntil = Date.now() + error.retryAfterMs
    unlisted.set(roomId, {failures: failures + 1, wait: Math.min(2 ** failures, LONGEST_WAIT)})
    console.warn('Couldn’t look for older threads with something new', error)
  })
  const inLine = fewAtOnce(LISTS_AT_ONCE, LIST_MS)
  /** The server wants to be left alone until then. */
  let quietUntil = 0
  const waiting = new Set<string>()
  /** For rooms that nobody looks at. After a start there can be one for each of them. */
  const lookInTurn = (roomId: string, failures = 0) => {
    if (waiting.has(roomId)) return
    waiting.add(roomId)
    inLine(async () => {
      waiting.delete(roomId)
      const isJoined = core.rooms().some(({room_id, state}) => room_id === roomId && state === 'joined')
      if (stopped || !isJoined) return
      if (Date.now() < quietUntil) unlisted.set(roomId, {failures, wait: Math.ceil((quietUntil - Date.now()) / RECOUNT_MS)})
      else await lookFurther(roomId, failures)
    }).catch(() => {}) // `lookFurther` has noted it
  }

  /** The newest message that a room had loaded. */
  const newestSeen = new Map<string, string>()
  const learnLoaded = (roomId: string, items: readonly TimelineItemView[]) => {
    const known = loaded.get(roomId) ?? new Map<string, Reply>()
    loaded.set(roomId, known)
    const gone = new Set(items.flatMap(({content, event_id}) => (content.kind === 'redacted' && event_id !== null && !deleted.has(event_id) ? [event_id] : [])))
    const isReplyGone = gone.size > 0 && repliesIn(roomId).some(({eventId}) => gone.has(eventId))
    gone.forEach(id => deleted.add(id))
    let isOther = false
    items.forEach(item => {
      if (item.event_id !== null) places.set(item.event_id, nextPlace++)
      fromItem(item).forEach(reply => {
        isOther ||= known.get(reply.eventId)?.inPassing !== reply.inPassing // or an edit has made an answer of it
        known.set(reply.eventId, reply)
      })
    })
    if (isOther || gone.size > 0) learnt(roomId)
    const newest = items.findLast(({event_id}) => event_id !== null)?.event_id
    if (!newest) return
    // At first, after missing too much to have it all, and before a reply that was deleted, there can be some further back that nothing here shows.
    const last = newestSeen.get(roomId)
    newestSeen.set(roomId, newest)
    if (last !== undefined && items.some(({event_id}) => event_id === last) && !isReplyGone) return
    void lookFurther(roomId)
  }

  const readInbox = async () => {
    // Those the engine takes for unread by themselves too, or many read ones could leave no place for them.
    const found = await Promise.all([true, false].map(include_read => notifications.inbox({filter: 'threads', include_read, limit: MOST_NOTIFIED})))
    const items = found.flatMap(page => page.items)
    const others = Map.groupBy(items.filter(({sender}) => sender !== core.userId), ({room_id}) => room_id)
    // Those that had some before too: the last one may have been deleted.
    for (const roomId of new Set([...notified.keys(), ...others.keys()])) {
      const [before, after] = [notified.get(roomId), byId((others.get(roomId) ?? []).flatMap(fromInbox))]
      notified.set(roomId, after)
      if (!sameKeys(before ?? new Map(), after)) learnt(roomId)
    }
  }
  let inboxAsked: Promise<void> | null = null
  const refreshInbox = () => {
    hasInbox = false
    const mine = (inboxAsked ?? Promise.resolve()).then(readInbox).then(() => true, error => {
      console.warn('Couldn’t look for new replies in threads', error)
      return false
    }).then(worked => {
      if (inboxAsked !== mine) return // and it's asked again already
      inboxAsked = null
      hasInbox = worked
      tellIfSettled()
    })
    inboxAsked = mine
  }
  const hasSteps = (roomId: string) => [...(loaded.get(roomId)?.values() ?? [])].some(({inPassing}) => inPassing)
  /** Another device may have read some. The engine knows, but doesn't say. Nor does anyone say what came in a room that isn't
   *  drawn, if it doesn't notify. Rooms with something said in passing are always counted: a reply may have joined it.
   *  And what didn't work is tried again. */
  const recount = () => {
    if (document.visibilityState !== 'visible') return
    tellAgain()
    const again = new Set([...unsure, ...[...news.keys()].filter(roomId => news.get(roomId)!.size > 0), ...[...loaded.keys()].filter(hasSteps)])
    unsure.clear() // before looking at what's loaded, which can make a room unsure again
    loaded.forEach((_, roomId) => learnLoaded(roomId, itemsIn(roomId)))
    again.forEach(refresh)
    unlisted.forEach((room, roomId) => {
      if (--room.wait > 0) return
      unlisted.delete(roomId)
      lookInTurn(roomId, room.failures)
    })
    if (!hasInbox && !inboxAsked) refreshInbox()
  }
  const stopListening = core.engine.onEvent(event => event.type === 'inbox_changed' && refreshInbox())
  const recounting = setInterval(recount, RECOUNT_MS)
  document.addEventListener('visibilitychange', recount)
  refreshInbox()

  const of = (roomId: string, threadId: string): News => news.get(roomId)?.get(threadId) ?? NONE
  const inRoom = (roomId: string): News => [...(news.get(roomId)?.values() ?? [])].reduce((sum, one) =>
    ({unread: sum.unread + one.unread, mayBeFewer: sum.mayBeFewer || one.mayBeFewer, notifying: sum.notifying + one.notifying, mentions: sum.mentions + one.mentions}), NONE)

  /** For the newest message of a room, if it's someone else's. Nothing comes after it, so in a thread with something new it's the last of that. */
  const isNewReply = ({id: roomId, notify}: RoomSummary, newest: string | null): boolean => {
    if (newest === null) return false
    const counted = repliesIn(roomId).find(({eventId}) => eventId === newest)
    if (counted) return !counted.inPassing && of(roomId, counted.threadId).unread > 0
    // The room can have it a moment before it's counted. It may turn out to be read.
    const item = itemsIn(roomId).find(({event_id}) => event_id === newest)
    if (item) return fromItem(item).some(({inPassing}) => !inPassing)
    // Nobody tells of a reply that doesn't notify, in a room that isn't open. Better to show words that were read than to hide new ones.
    return notify !== 'all' && newest !== lastRead.get(roomId)
  }
  const summaries = new WeakMap<RoomSummary, {news: ReadonlyMap<string, News>; summary: RoomSummary}>()
  return {
    of, inRoom, refresh, comesAfter,
    /** A reply that achat knows of, unless it was deleted. */
    replyOf: (roomId: string, eventId: string) => (deleted.has(eventId) ? undefined : notified.get(roomId)?.get(eventId) ?? loaded.get(roomId)?.get(eventId)),
    /** Whether the engine knows this one as something to be told about, and has none of that kind left in its thread. It goes by the order they came in,
     *  while the clocks of two servers can disagree. */
    isCountedAsRead: (roomId: string, eventId: string): boolean => {
      const reply = notified.get(roomId)?.get(eventId)
      return !!reply && !busy.has(roomId) && !uncounted.has(roomId) && of(roomId, reply.threadId).notifying === 0
    },
    /** Only for what was loaded, because times can be wrong. */
    isBefore: (eventId: string, other: string) => isPlacedAfter(other, eventId),
    /** What a room has loaded now. */
    learnLoaded,
    /** First messages of threads, from the server: of all there are, or a part. */
    learnListed,
    /** False while something may be new that isn't counted yet. The interface hears when that's over. */
    settled: () => {
      someoneWaits ||= !settled()
      return settled()
    },
    /** The replies that the room's news counted last. Of others, nobody has been told. Undefined before the
     *  first count, unless the server's list shows that there's nothing to count. */
    told: (roomId: string): Pick<ReadonlySet<string>, 'has'> | undefined => counted.get(roomId) ?? (listed.has(roomId) && !repliesIn(roomId).length ? new Set() : undefined),
    /** The last message in each thread that has something new, of those that were counted. */
    newest: (roomId: string): {threadId: string; eventId: string; at: number; notifying: number}[] => {
      const threads = news.get(roomId)
      if (!threads?.size) return []
      return [...Map.groupBy([...counted.get(roomId)?.values() ?? []].filter(({eventId}) => !deleted.has(eventId)), ({threadId}) => threadId)].filter(([threadId]) => threads.has(threadId))
        .map(([threadId, replies]) => ({...mayBeLast(replies, readHere(roomId, threadId)).reduce((last, reply) => (comesAfter(last, reply) ? last : reply)), notifying: threads.get(threadId)!.notifying}))
    },
    /** The same summary with what's new in its threads. The same object as long as nothing changes. `newest` is the message that its preview shows, if it's someone else's. */
    addTo: (room: RoomSummary, newest: string | null): RoomSummary => {
      const threads = news.get(room.id)
      if (!threads?.size) return room
      const before = summaries.get(room)
      if (before?.news === threads) return before.summary
      const {unread, mayBeFewer, notifying, mentions} = inRoom(room.id)
      const isNew = isNewReply(room, newest)
      told.set(room.id, {room, newest, isNew})
      const newOnlyInThreads = room.quietNews || isNew ? 0 : unread
      const summary = {...room, unread: room.unread + notifying, mentions: room.mentions + mentions, quietNews: room.quietNews || unread > 0, newOnlyInThreads, newInThreadsMayBeFewer: newOnlyInThreads > 0 && mayBeFewer}
      summaries.set(room, {news: threads, summary})
      return summary
    },
    stop: () => {
      stopped = true
      stopListening()
      clearInterval(recounting)
      document.removeEventListener('visibilitychange', recount)
    },
  }
}
export type ThreadNews = ReturnType<typeof createThreadNews>

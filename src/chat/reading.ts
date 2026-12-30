import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message, Seen, Sharing} from './api'
import {eventIdOf, sentAt, type ChatCore} from './core'
import {fewAtOnce, TookTooLong} from './fewAtOnce'
import {loadBackTo} from './history'
import {createKeptMarks, type KeptMark} from './keptMarks'
import {isForNow} from './lockedReplies'
import {hasArrived, isByProgram, isMessage, repliesTo} from './message'
import type {ThreadsSince} from './threadNews'
import type {ThreadIn} from './threads'
import {placeOf, type Timeline} from './timeline'
import {createTyping} from './typing'
import {unreadFromIn} from './unreadFrom'

const SHARING_KEY = 'achat.sharing'
const DEFAULT_SHARING: Sharing = {reading: true, typing: true}
const NOTHING_SHARED: Sharing = {reading: false, typing: false}

/** A thread each, because marking all of a room can be a request for hundreds. */
const MARKS_AT_ONCE = 3
const MARK_MS = 30_000
/** For what may never work. */
const MOST_TRIES = 5

/** The clocks of two devices rarely agree. On one that's further behind than this, replies that were read together in a chat
 *  that isn't open can show as new until the server has answered. */
const CLOCKS_DIFFER_MS = 5 * 60_000
const isFarAhead = (at: number) => at > Date.now() + CLOCKS_DIFFER_MS

const readSharing = (): Sharing => {
  try {
    const saved = JSON.parse(localStorage.getItem(SHARING_KEY) ?? '{}') as Partial<Sharing>
    return {reading: saved.reading ?? DEFAULT_SHARING.reading, typing: saved.typing ?? DEFAULT_SHARING.typing}
  } catch {
    // There may have been a choice to share nothing.
    return NOTHING_SHARED
  }
}

/** The last thing someone has read. */
export interface ReadUpTo {
  /** Null when only the time is known. */
  eventId: string | null
  /** When it was sent, or null until that's known. */
  at: number | null
  /** It was read here, and the server knows, or is still to be told. */
  told?: 'yes' | 'later'
}
/** Something read here. */
interface Mark extends ReadUpTo, KeptMark {
  eventId: string
  at: number
  /** Somebody chose not to share it when they read it. The engine has only one choice for all, so while that's to share,
   *  this can't be told. */
  isPrivate: boolean
  failures: number
}
export type MarkRead = (roomId: string, threadId: string | null, upTo: {eventId: string; at: number}) => Promise<void>

/**
 * The first of others' messages after what was read last. `known` is false when what's loaded
 * doesn't go back far enough to tell.
 *
 * What was read last can be something that isn't shown, such as a reaction, so the time decides
 * when it isn't in the list.
 */
export const firstUnread = (items: readonly TimelineItemView[], {eventId, at}: ReadUpTo, counts = isMessage): {known: boolean; item?: TimelineItemView} => {
  const index = eventId === null ? -1 : items.findIndex(item => item.event_id === eventId)
  const events = items.filter(item => item.event_id !== null)
  if (index < 0 && (at === null || !events.length || events[0].timestamp > at)) return {known: false}
  return {known: true, item: (index < 0 ? events.filter(item => item.timestamp > at!) : items.slice(index + 1)).find(item => !item.is_own && counts(item))}
}

/** What somebody has said themselves that they've read last, and when (`createReached`). */
export interface ToldRead {
  eventId: string
  at: number | null
}
/** What's known of who has read what, besides what the engine's list says. */
export interface Signs {
  told: ReadonlyMap<string, ToldRead>
  /** Whether the engine only guesses that somebody has read something, because they sent something else at this time (`createGuesses`). */
  isGuess: (personId: string, at: number) => boolean
  /** When something was sent that isn't in the list, such as a reaction. */
  sentAt: (eventId: string) => number | null
}
const NO_SIGNS: Signs = {told: new Map(), isGuess: () => false, sentAt: () => null}

/**
 * Whom this shows to have read everything up to here, and when they said so. Receipts say it, and nothing else does with a time. Besides, whoever
 * writes here has read what's before that, and whoever reacts has read what that's on. But not whoever changes their name, which reaches all rooms
 * at once, nor for the room whoever writes in a thread, nor does it count what a program sends for them.
 */
const readersAt = (item: TimelineItemView, isShown: boolean, {told, isGuess}: Signs): Map<string, number | null> => {
  const readers = new Map<string, number | null>()
  if (isShown) {
    item.reactions.forEach(({senders}) => senders.forEach(id => readers.set(id, null)))
    if (item.sender && !isByProgram(item)) readers.set(item.sender, null)
  }
  for (const id of item.read_by) {
    const [at, said] = [item.read_timestamps?.[id] ?? null, told.get(id)]
    // Only a receipt can be without a time. What they sent themselves is counted above.
    if (at !== null && said ? said.at === at : id !== item.sender && (at === null || !isGuess(id, at))) readers.set(id, at)
  }
  return readers
}
/** Where each has said that they are, by the item's place. A receipt can be for something that isn't in the list. */
const toldIn = (items: readonly TimelineItemView[], {told, sentAt}: Signs): ReadonlyMap<number, [string, number | null][]> => {
  const places = new Map<number, [string, number | null][]>()
  for (const [personId, {eventId, at}] of told) {
    const itself = items.findLastIndex(({event_id: id}) => id === eventId)
    const sent = itself < 0 ? sentAt(eventId) : null
    const place = sent === null ? itself : items.findLastIndex(({event_id: id, timestamp}) => id !== null && timestamp <= sent)
    places.set(place, [...places.get(place) ?? [], [personId, at]])
  }
  return places
}
const showsIn = (threadId: string | null) => (item: TimelineItemView) => isMessage(item) && (threadId !== null || repliesTo(item) === null)

/** At which message each of the others is: the last one they've read. Leaves out those who wrote that one, because that says it already. */
export const seenBy = (items: readonly TimelineItemView[], me: string, threadId: string | null = null, signs = NO_SIGNS): Map<string, Seen[]> => {
  const isShown = showsIn(threadId)
  const seen = new Map<string, Seen[]>()
  const [arrived, done] = [new Map<string, number | null>(), new Set([me])]
  const told = toldIn(items, signs)
  for (const [i, item] of [...items.entries()].reverse()) {
    const shown = isShown(item)
    const arrive = (at: number | null, id: string) => { if (!done.has(id) && (arrived.get(id) ?? null) === null) arrived.set(id, at) }
    told.get(i)?.forEach(([id, at]) => arrive(at, id))
    readersAt(item, shown, signs).forEach(arrive)
    if (!shown || !item.event_id) continue
    if (!isByProgram(item) && item.sender) {
      done.add(item.sender)
      arrived.delete(item.sender)
    }
    if (arrived.size) seen.set(item.event_id, [...arrived].map(([id, at]) => ({id, at})))
    arrived.forEach((_, id) => done.add(id))
    arrived.clear()
  }
  return seen
}

/** When the last of one's own messages was sent that this person has read, by the server's clock. 0 if none of these. */
export const readUpTo = (items: readonly TimelineItemView[], personId: string, threadId: string | null = null, signs = NO_SIGNS): number => {
  const isShown = showsIn(threadId)
  const told = toldIn(items, signs)
  const at = items.findLastIndex((item, i) => told.get(i)?.some(([id]) => id === personId) || readersAt(item, isShown(item), signs).has(personId))
  return items.slice(0, at + 1).findLast(item => item.is_own && isShown(item) && hasArrived(item))?.timestamp ?? 0
}

/** Whether something is in a thread, or in the room itself. To the server, what a thread is about isn't in it,
 *  and it refuses to hear that it was read there. */
const isIn = (repliesIn: string | null, threadId: string | null) => (repliesIn === null) === (threadId === null)
/** What can be unread in a thread, or in the room itself. */
const countsIn = (threadId: string | null) => (item: TimelineItemView) => isIn(repliesTo(item), threadId) && isMessage(item)

/** `ifOpen` gives a timeline without loading it, for marking rooms read that nobody looks at.
 *  `threadsSince` says where reading begins in a thread the server knows nothing about, and `isBefore` whether one message is
 *  known to come before another. */
export const createReading = (core: ChatCore, timelineOf: (roomId: string, threadId: string | null) => Timeline, ifOpen: (roomId: string, threadId: string | null) => Timeline | undefined,
  {threadsSince, onThreadRead, isBefore, missedIn}: {threadsSince: ThreadsSince; onThreadRead: (roomId: string) => void; isBefore: (eventId: string, other: string) => boolean; missedIn: (room: Timeline) => Promise<boolean> | null}) => {
  const {timeline, account} = core.engine.rpc
  let sharing = readSharing()
  const typing = createTyping(core, () => sharing.typing)
  // The engine keeps receipts to yourself until told otherwise, so nothing leaks if this fails.
  let told: Promise<unknown>
  let isRefused = false
  const tellEngine = () => {
    const mine = account.setReadReceipts({public: sharing.reading})
    ;[told, isRefused] = [mine, false]
    mine.catch(() => { isRefused = told === mine })
  }
  tellEngine()
  /** What to share can change while it waits. */
  const engineKnows = async () => {
    if (isRefused) tellEngine()
    for (let last: typeof told | undefined; last !== told;) await (last = told)
  }

  /** What was read here, by room and thread. The server's answer to it takes a while to come back, or longer when offline. */
  const kept = createKeptMarks(core.userId)
  /** A message can say that it's from much later. Until then, it would hide whatever is new after it. */
  const toMark = ({eventId, at, isPrivate}: KeptMark): Mark => ({eventId, at: isFarAhead(at) ? Date.now() : at, isPrivate, failures: 0})
  const readHere = new Map<string, Mark>(kept.all().map(([place, mark]) => [place, {...toMark(mark), told: 'later'}]))
  /** There's nothing more to tell of it. */
  const setDone = (place: string, mine: Mark) => { if (readHere.get(place) === mine) kept.forget(place, mine.eventId) }

  /** The server keeps how far you've read apart for each thread. */
  const lastRead = async (roomId: string, threadId: string | null): Promise<{receipt?: ReadUpTo; here?: ReadUpTo}> => {
    const {main, threads} = await timeline.unreadDiagnostics({room_id: roomId, thread_roots: threadId === null ? [] : [threadId]})
    const eventId = (threadId === null ? main : threads.find(({root_event_id}) => root_event_id === threadId))?.receipt_event_id ?? null
    const receipt = eventId !== null ? {eventId, at: null} : threadId !== null ? {eventId: null, at: (await threadsSince(roomId, main.receipt_event_id)).at} : undefined
    return {receipt, here: readHere.get(placeOf(roomId, threadId))}
  }

  /** The server wants to be left alone until then. */
  let pause: {until: number; error: EngineError} | null = null
  const inLine = fewAtOnce(MARKS_AT_ONCE, MARK_MS)
  const tellOfThread = async (roomId: string, threadId: string, mine: Mark) => {
    // It can be from before achat was started. Whether somebody has read further on another device since, only the order of the
    // messages says (`wasHeard`): the time that the engine has for that can be the one of reading. In doubt it's told, because
    // one too many does no harm.
    if (core.rooms().some(({room_id, state}) => room_id === roomId && state !== 'joined')) return setDone(placeOf(roomId, threadId), mine)
    const mayTell = () => {
      // While it waited, somebody can have read further, here or elsewhere.
      if (mine.told === 'yes' || readHere.get(placeOf(roomId, threadId)) !== mine) return false
      if (!mine.isPrivate || !sharing.reading) return true
      mine.told = 'later'
      return false
    }
    if (!mayTell()) return // before asking for anything, because each failure counts
    await engineKnows()
    if (!mayTell()) return
    if (pause && Date.now() < pause.until) throw pause.error
    try {
      await timeline.markRead({room_id: roomId, event_id: mine.eventId, thread_root: threadId})
    } catch (error) {
      if (error instanceof EngineError && error.retryAfterMs) pause = {until: Date.now() + error.retryAfterMs, error}
      throw error
    }
    mine.told = 'yes'
    setDone(placeOf(roomId, threadId), mine)
  }
  const tell = async (roomId: string, threadId: string, mine: Mark) => {
    mine.told = undefined
    try {
      await inLine(() => tellOfThread(roomId, threadId, mine))
    } catch (error) {
      if (!isForNow(error) && !(error instanceof TookTooLong)) mine.failures++
      if (mine.failures < MOST_TRIES) mine.told = 'later'
      else setDone(placeOf(roomId, threadId), mine)
      throw error
    }
  }
  /** Tells the server again how far threads were read, where that didn't work. Here they count as read already, so nobody would
   *  press anything again, and other devices would go on showing them as new. */
  const tellAgain = () => readHere.forEach((mine, place) => {
    const [roomId, threadId] = place.split(' ')
    if (threadId && mine.told === 'later') tell(roomId, threadId, mine).catch(() => {})
  })
  /** For what somebody does now. Finding out what it is can take a while, and what they share by then can be another choice. */
  const marking = (): MarkRead => {
    const isPrivate = !sharing.reading
    return async (roomId, threadId, {eventId, at}) => {
      // What's marked can have been found out before somebody read further, and would lead back.
      const here = readHere.get(placeOf(roomId, threadId))
      if (threadId !== null && here && isBefore(eventId, here.eventId)) return
      const mine = toMark({eventId, at, isPrivate})
      readHere.set(placeOf(roomId, threadId), mine)
      if (threadId !== null) {
        kept.keep(placeOf(roomId, threadId), mine)
        onThreadRead(roomId)
        return tell(roomId, threadId, mine)
      }
      await engineKnows()
      if (isPrivate && sharing.reading) return
      await timeline.markRead({room_id: roomId, event_id: eventId, fully_read: true})
    }
  }

  /** The first message after what was read last. */
  const firstSinceRead = async (roomId: string, threadId: string | null): Promise<string | null> => {
    const room = timelineOf(roomId, threadId)
    const counts = countsIn(threadId)
    const all = () => room.items.find(item => !item.is_own && counts(item))
    await room.opened
    // As in a new one, which has only the message it's about.
    if (threadId !== null && room.reachedStart && !all()) return null
    const {receipt, here} = await lastRead(roomId, threadId)
    const from = receipt ?? here
    if (!from) return null
    let read = {...from, at: from.at ?? room.items.find(item => item.event_id === from.eventId)?.timestamp ?? null}
    // Not waited for at first: the messages may show it sooner.
    // If nobody knows when it was sent, what was read here is all there is to go by.
    const timed = read.at === null && read.eventId !== null ? sentAt(core.engine, roomId, read.eventId).then(at => { read.at = at }, () => { read = here ?? read }) : null
    const latest = () => (here?.at && read.at !== null && here.at > read.at ? here : read)
    const search = () => {
      const found = firstUnread(room.items, latest(), counts)
      // With a thread's first message come all the others, so nothing is left to wait for.
      const complete = room.items.some(({event_id}) => event_id !== null && event_id === threadId)
      return !found.known && complete && latest().at !== null ? {known: true, item: all()} : found
    }
    let found: ReturnType<typeof search>
    do {
      if (!await loadBackTo(room, () => search().known)) await timed
      found = search()
    } while (found.item && !isIn(await room.threadOf(found.item).catch(() => null), threadId))
    if (found.known) return found.item?.event_id ?? null
    // Reading began before anything there is now, so all of it is unread. Without knowing that, guessing would mark it read.
    if (room.reachedStart && latest().at !== null) return all()?.event_id ?? null
    throw new Error('What was read last is too far back.')
  }

  /** The same in a thread as in its room. */
  const shared = {
    sharing: () => sharing,
    share: async change => {
      sharing = {...sharing, ...change}
      void core.changed()
      tellEngine() // first, because saving can fail
      let isKept = true
      try {
        localStorage.setItem(SHARING_KEY, JSON.stringify(sharing))
      } catch {
        isKept = false
      }
      await engineKnows()
      return isKept
    },
  } satisfies Partial<ChatApi['reading']>

  const inside = (threadIn: ThreadIn): ChatApi['reading'] => ({
    ...shared,
    typing: roomId => typing.in(roomId, threadIn(roomId)),
    setTyping: (roomId, on) => typing.tell(roomId, threadIn(roomId), on),
    firstUnread: async roomId => {
      const threadId = threadIn(roomId)
      const since = await firstSinceRead(roomId, threadId)
      const marked = threadId === null ? await unreadFromIn(core.engine, roomId) : null
      if (marked === null) return since
      const room = timelineOf(roomId, null)
      const indexOfMarked = () => room.items.findIndex(({event_id}) => event_id === marked)
      if (!await loadBackTo(room, () => indexOfMarked() >= 0)) return since
      // What nobody has read yet can be further up. Beginning below it would count it as read.
      const from = indexOfMarked()
      return room.items.find((item, i) => item.event_id !== null && (item.event_id === since || (i >= from && countsIn(null)(item))))?.event_id ?? null
    },
    position: async roomId => {
      const threadId = threadIn(roomId)
      const [{main, threads}, marked] = await Promise.all([
        timeline.unreadDiagnostics({room_id: roomId, thread_roots: threadId === null ? [] : [threadId]}),
        threadId === null ? unreadFromIn(core.engine, roomId) : null,
      ])
      return JSON.stringify([main.receipt_event_id, threads.find(({root_event_id}) => root_event_id === threadId)?.receipt_event_id, marked])
    },
    missed: roomId => missedIn(timelineOf(roomId, threadIn(roomId))),
    markRead: async (roomId, upTo?: Message) => {
      const markRead = marking()
      const isPrivate = !sharing.reading
      const threadId = threadIn(roomId)
      // What the engine would take for the room by itself can be in a thread, which nobody has read there.
      const open = ifOpen(roomId, threadId)
      const loaded = open?.items ?? []
      const indexOf = (eventId: string | null | undefined) => (eventId ? loaded.findIndex(({event_id}) => event_id === eventId) : -1)
      const seen = loaded.slice(0, upTo && indexOf(eventIdOf(upTo)) + 1)
      for (const item of seen.toReversed()) {
        if (item.event_id === null || !isIn(await open!.threadOf(item), threadId)) continue
        const isPassed = indexOf(readHere.get(placeOf(roomId, threadId))?.eventId) > indexOf(item.event_id) // while this one was asking
        if (isPassed && (threadId !== null || await unreadFromIn(core.engine, roomId) === null)) return
        return markRead(roomId, threadId, {eventId: item.event_id, at: item.timestamp})
      }
      if (seen.length) return // and so far nobody has seen anything but threads
      await engineKnows()
      if (threadId === null && !(isPrivate && sharing.reading)) await timeline.markRead({room_id: roomId, event_id: upTo && eventIdOf(upTo), fully_read: true})
    },
  })
  return {
    inside, marking, tellAgain,
    readHere: (roomId: string, threadId: string): ReadUpTo | undefined => readHere.get(placeOf(roomId, threadId)),
    /** The server has heard that it was read this far or further, as on another device. */
    wasHeard: (roomId: string, threadId: string) => {
      const [place, mine] = [placeOf(roomId, threadId), readHere.get(placeOf(roomId, threadId))]
      if (!mine) return
      mine.told = 'yes'
      setDone(place, mine)
    },
  }
}

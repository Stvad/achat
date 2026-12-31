import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Drafts, Message, ThreadEnd, ThreadPage, ThreadSummary} from './api'
import type {ChatCore} from './core'
import {didFail, isLocked, isMessage, repliesTo, toDeleted, toMessage, type OwnMessage} from './message'
import {ANSWER_MS, askForThread} from './lockedReplies'
import {inTime} from './people'
import type {MarkRead, ReadUpTo} from './reading'
import {createReadInThreads} from './readInThreads'
import type {News, ThreadNews} from './threadNews'
import {possibleTime} from './time'
import {placeOf} from './timeline'
import {inWords} from './words'

/** Which of a room's threads something is about. Null for the room itself. */
export type ThreadIn = (roomId: string) => string | null
export const NO_THREAD: ThreadIn = () => null

/** What differs between a room and one of its threads. */
type View = Pick<ChatApi, 'messages' | 'happenings' | 'history' | 'reading'>
type Limited = Pick<ChatApi['threads'], 'here' | 'in'>

/** The same, where each place is that place in a thread. */
const within = (drafts: Drafts, threadId: string): Drafts => {
  const at = (place: string) => placeOf(place, threadId)
  const end = at('')
  const isHere = (place: string) => place.endsWith(end)
  const roomOf = (place: string) => place.slice(0, -end.length)
  return {
    saved: part => new Map([...drafts.saved(part)].flatMap(([place, value]) => (isHere(place) ? [[roomOf(place), value]] : []))),
    save: (part, place, value) => drafts.save(part, at(place), value),
    texts: drafts.texts,
    files: {
      all: async part => (await drafts.files.all(part)).flatMap(file => (isHere(file.place) ? [{...file, place: roomOf(file.place)}] : [])),
      newId: drafts.files.newId,
      keep: (part, place, ...rest) => drafts.files.keep(part, at(place), ...rest),
      hold: (part, place, id) => drafts.files.hold(part, at(place), id),
      drop: (part, place, id) => drafts.files.drop(part, at(place), id),
      // Asked only from outside.
      places: drafts.files.places,
      subscribe: drafts.files.subscribe,
    },
  }
}

/** Makes the chat objects that are limited to one thread. */
export const createThreads = (chat: Omit<ChatApi, 'threads'>, viewOf: (threadIn: ThreadIn) => View, all: Omit<ChatApi['threads'], keyof Limited>): ChatApi['threads'] => {
  const known = new Map<string, ChatApi>()
  const limitedTo = (only: string, threadId: string): ChatApi => {
    const threadIn: ThreadIn = roomId => (roomId === only ? threadId : null)
    const into = <Outgoing extends {threadId?: string | null}>(roomId: string, outgoing: Outgoing): Outgoing => ({...outgoing, threadId: threadIn(roomId) ?? outgoing.threadId})
    return {
      ...chat,
      ...viewOf(threadIn),
      threads: {...threads, here: threadId},
      drafts: within(chat.drafts, threadId),
      sendText: (roomId, text) => chat.sendText(roomId, into(roomId, text)),
      places: {...chat.places, send: (roomId, place) => chat.places.send(roomId, into(roomId, place))},
      attachments: {...chat.attachments, send: (roomId, attachment) => chat.attachments.send(roomId, into(roomId, attachment))},
    }
  }
  const threads: ChatApi['threads'] = {
    ...all,
    here: null,
    in: (roomId, threadId) => {
      const place = placeOf(roomId, threadId)
      const limited = known.get(place) ?? limitedTo(roomId, threadId)
      known.set(place, limited)
      return limited
    },
  }
  return threads
}

/** Enough for a line on a wide screen. */
const END_CHARS = 200
const toEnd = (last: OwnMessage): ThreadEnd => ({senderName: last.senderName, mine: last.mine, trustIssue: last.trustIssue, words: inWords(last).slice(0, END_CHARS)})

/** The threads in what a room has loaded, by their first message. Counted here, because the engine's own count is
 *  missing for threads from further back. What's loaded goes up to the newest message, so with a thread's first one
 *  come all the others. */
export const summarizeThreads = (items: readonly TimelineItemView[], read: (item: TimelineItemView) => OwnMessage | null, newsIn: (threadId: string) => Pick<News, 'unread' | 'mayBeFewer'>): Map<string, ThreadSummary> => {
  const replies = items.filter(item => repliesTo(item) !== null && isMessage(item))
  return new Map([...Map.groupBy(replies, item => repliesTo(item)!)].map(([threadId, all]) => {
    const sent = all.filter(item => !didFail(item))
    const latest = sent.toReversed().flatMap(item => read(item) ?? [])
    const people = new Map<string, ThreadSummary['people'][number]>()
    for (const {senderId: id, senderName: name, senderPicture: picture} of latest) if (!people.has(id)) people.set(id, {id, name, picture})
    const {unread, mayBeFewer} = newsIn(threadId)
    return [threadId, {
      replies: sent.length, lastAt: possibleTime(sent.at(-1)?.timestamp ?? 0), unread, mayBeFewer, failed: sent.length < all.length,
      people: [...people.values()],
      last: latest[0] ? toEnd(latest[0]) : null,
    }]
  }))
}

/** What there is to know about a room's threads from outside them. `itemsIn` gives what a room has loaded, threads included, and
 *  `threadOf` finds out where one of these belongs, also if it can't be decrypted. */
export const createThreadList = (core: ChatCore, news: ThreadNews, {itemsIn, threadOf, marking, readHere}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  threadOf: (roomId: string, item: TimelineItemView) => Promise<string | null>
  marking: () => MarkRead
  readHere: (roomId: string, threadId: string) => ReadUpTo | undefined
}): Omit<ChatApi['threads'], keyof Limited> => {
  const {engine, userId} = core
  const {timeline} = engine.rpc
  const toStart = (roomId: string, item: TimelineItemView): Message[] => {
    const own = toMessage(item, roomId, userId) ?? toDeleted(item, roomId, userId)
    const {num_replies: replies = 0, latest_timestamp: lastAt} = item.thread_summary ?? {}
    if (!own?.eventId || !replies) return []
    const {unread, mayBeFewer} = news.of(roomId, own.eventId)
    return [{...own, replyTo: null, linked: [], seenBy: [], read: null, isChanging: false, thread: {replies, lastAt: possibleTime(lastAt ?? item.timestamp), unread, mayBeFewer, failed: false, people: [], last: null}}]
  }
  const newsIn = (roomId: string, threadId?: string) => (threadId === undefined ? news.inRoom(roomId) : news.of(roomId, threadId))
  const pageFrom = async (roomId: string, from: string | null): Promise<ThreadPage> => {
    const {roots, next_batch: next} = await timeline.listThreads({room_id: roomId, from})
    news.learnListed(roomId, roots, from === null && next === null)
    return {threads: roots.flatMap(item => toStart(roomId, item)), more: next === null || next === from ? null : () => pageFrom(roomId, next)}
  }
  /** Until somebody asks which thread a message is in that can't be decrypted, it shows in the room. So whoever marks all of the
   *  room as read means those at its end too, though none of them has been counted. Not if another reply may come before it that
   *  nobody was told of. `counted` are those that are marked anyway, by thread. */
  const markLocked = async (roomId: string, counted: ReadonlyMap<string, string>, markRead: MarkRead) => {
    const told = news.told(roomId)
    if (!told) return
    const items = itemsIn(roomId).filter(({event_id}) => event_id !== null)
    /** The thread of each that turns out to be in one. */
    const found = new Map<TimelineItemView, string>()
    for (const item of items.toReversed()) {
      const threadId = await threadOf(roomId, item).catch(() => null)
      if (threadId === null) break
      if (isLocked(item)) found.set(item, threadId)
    }
    await Promise.all([...new Set(found.values())].map(async threadId => {
      const inIt = items.filter(item => item.event_id === threadId || (found.get(item) ?? repliesTo(item)) === threadId)
      const isKnown = ({event_id, is_own}: TimelineItemView) => (counted.has(threadId) ? event_id === counted.get(threadId) : event_id === threadId || is_own || told.has(event_id!))
      const known = inIt.findLastIndex(isKnown)
      if (known < 0) return
      const after = inIt.slice(known + 1).filter(({is_own}) => !is_own)
      const untold = after.findIndex(item => !found.has(item) && isMessage(item))
      const last = after.slice(0, untold < 0 ? undefined : untold).findLast(item => found.has(item))
      const indexOf = (eventId: string | null | undefined) => itemsIn(roomId).findIndex(({event_id}) => event_id !== null && event_id === eventId)
      // Somebody can have read further while the server was asked.
      if (last && indexOf(readHere(roomId, threadId)?.eventId) < indexOf(last.event_id)) await markRead(roomId, threadId, {eventId: last.event_id!, at: last.timestamp})
    }))
  }
  return {
    of: async (roomId, eventId) => {
      const loaded = itemsIn(roomId).find(({event_id}) => event_id === eventId)
      if (loaded && !isLocked(loaded)) return repliesTo(loaded)
      return inTime<string | null | undefined>(askForThread(engine, roomId, eventId), undefined, ANSWER_MS)
    },
    unread: (roomId, threadId) => newsIn(roomId, threadId).unread,
    mayBeFewer: (roomId, threadId) => newsIn(roomId, threadId).mayBeFewer,
    settled: news.settled,
    areRead: createReadInThreads(core, news, readHere),
    news: roomId => news.newest(roomId),
    failed: roomId => itemsIn(roomId).some(item => repliesTo(item) !== null && didFail(item)),
    list: roomId => pageFrom(roomId, null),
    markAllRead: async roomId => {
      const [counted, markRead] = [news.newest(roomId), marking()]
      await Promise.all([...counted.map(({threadId, eventId, at}) => markRead(roomId, threadId, {eventId, at})), markLocked(roomId, new Map(counted.map(({threadId, eventId}) => [threadId, eventId])), markRead)])
    },
  }
}

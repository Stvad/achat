import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Drafts, Message, ThreadEnd, ThreadPage, ThreadSummary} from './api'
import type {ChatCore} from './core'
import {didFail, isMessage, repliesTo, toDeleted, toMessage, type OwnMessage} from './message'
import type {ThreadNews} from './threadNews'
import {possibleTime} from './time'
import {placeOf} from './timeline'

/** Which of a room's threads something is about. Null for the room itself. */
export type ThreadIn = (roomId: string) => string | null
export const NO_THREAD: ThreadIn = () => null

/** What differs between a room and one of its threads. */
type View = Pick<ChatApi, 'messages' | 'history' | 'reading'>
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

/** The thread an event says it's in. Its sender wrote it, so nothing about its shape is certain. */
export const threadInSource = (source: string): string | null => {
  const {content} = JSON.parse(source) as {content?: {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null}
  const relation = content?.['m.relates_to']
  return relation?.rel_type === 'm.thread' && typeof relation.event_id === 'string' ? relation.event_id : null
}

/** Enough for a line on a wide screen. */
const END_CHARS = 200
const toEnd = ({senderName, mine, kind, body, caption, trustIssue, attachment}: OwnMessage): ThreadEnd =>
  ({senderName, mine, kind, body: body.slice(0, END_CHARS), caption: caption?.slice(0, END_CHARS) ?? null, trustIssue, voice: attachment?.voice ?? false})

/** The threads in what a room has loaded, by their first message. Counted here, because the engine's own count is
 *  missing for threads from further back. What's loaded goes up to the newest message, so with a thread's first one
 *  come all the others. */
export const summarizeThreads = (items: readonly TimelineItemView[], read: (item: TimelineItemView) => OwnMessage | null, unreadIn: (threadId: string) => number): Map<string, ThreadSummary> => {
  const replies = items.filter(item => repliesTo(item) !== null && isMessage(item))
  return new Map([...Map.groupBy(replies, item => repliesTo(item)!)].map(([threadId, all]) => {
    const sent = all.filter(item => !didFail(item))
    const latest = sent.toReversed().flatMap(item => {
      const message = read(item)
      return message ? [{message, picture: item.sender_avatar}] : []
    })
    const people = new Map<string, ThreadSummary['people'][number]>()
    for (const {message: {senderId: id, senderName: name}, picture} of latest) if (!people.has(id)) people.set(id, {id, name, picture})
    return [threadId, {
      replies: sent.length, lastAt: possibleTime(sent.at(-1)?.timestamp ?? 0), unread: unreadIn(threadId), failed: sent.length < all.length,
      people: [...people.values()],
      last: latest[0] ? toEnd(latest[0].message) : null,
    }]
  }))
}

/** Someone waits for it with nothing to look at. */
const ANSWER_MS = 3000

/** What there is to know about a room's threads from outside them. `itemsIn` gives what a room has loaded, threads included. */
export const createThreadList = ({engine, userId}: ChatCore, news: ThreadNews, {itemsIn, markRead}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  markRead: (roomId: string, threadId: string, upTo: {eventId: string; at: number}) => Promise<void>
}): Omit<ChatApi['threads'], keyof Limited> => {
  const {timeline} = engine.rpc
  const toStart = (roomId: string, item: TimelineItemView): Message[] => {
    const own = toMessage(item, roomId, userId) ?? toDeleted(item, roomId, userId)
    const {num_replies: replies = 0, latest_timestamp: lastAt} = item.thread_summary ?? {}
    if (!own?.eventId || !replies) return []
    return [{...own, replyTo: null, seenBy: [], thread: {replies, lastAt: possibleTime(lastAt ?? item.timestamp), unread: news.of(roomId, own.eventId).unread, failed: false, people: [], last: null}}]
  }
  const pageFrom = async (roomId: string, from: string | null): Promise<ThreadPage> => {
    const {roots, next_batch: next} = await timeline.listThreads({room_id: roomId, from})
    news.learnListed(roomId, roots, from === null && next === null)
    return {threads: roots.flatMap(item => toStart(roomId, item)), more: next === null ? null : () => pageFrom(roomId, next)}
  }
  return {
    of: async (roomId, eventId) => {
      const loaded = itemsIn(roomId).find(({event_id}) => event_id === eventId)
      if (loaded) return repliesTo(loaded)
      const asked = timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false}).then(({source}) => threadInSource(source)).catch(() => null)
      return Promise.race([asked, new Promise<null>(resolve => setTimeout(resolve, ANSWER_MS, null))])
    },
    unread: (roomId, threadId) => (threadId === undefined ? news.inRoom(roomId) : news.of(roomId, threadId)).unread,
    settled: news.settled,
    news: roomId => news.newest(roomId),
    failed: roomId => itemsIn(roomId).some(item => repliesTo(item) !== null && didFail(item)),
    list: roomId => pageFrom(roomId, null),
    markAllRead: async roomId => {
      await Promise.all(news.newest(roomId).map(({threadId, ...upTo}) => markRead(roomId, threadId, upTo)))
    },
  }
}

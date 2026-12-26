import type {InboxItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {isMessage, repliesTo} from './message'
import type {ReadUpTo} from './reading'

/** What others wrote in a thread that hasn't been read. */
export interface News {
  unread: number
  /** Of those, the ones this person wants to be told about, as `RoomSummary.unread` counts them. */
  notifying: number
  mentions: number
}
const NONE: News = {unread: 0, notifying: 0, mentions: 0}

/** Someone else's message in a thread. */
interface Reply {
  threadId: string
  eventId: string
  at: number
  notifying: boolean
  mention: boolean
}

const SINCE_KEY = 'achat.threads'
/**
 * When this device began to show threads apart from their rooms, or signed in.
 *
 * The server says how far you've read a thread only once you've opened it or written in it. In any other,
 * what came after this is new. Reading the room can't stand for reading a thread, because the room doesn't
 * show what's in it, and without a beginning every old thread would be new.
 */
export const threadsSince = (deviceId: string): number => {
  try {
    const saved = JSON.parse(localStorage.getItem(SINCE_KEY) ?? '{}') as {deviceId?: unknown; at?: unknown}
    if (saved.deviceId === deviceId && typeof saved.at === 'number') return saved.at
  } catch { /* as if there were none */ }
  const at = Date.now()
  localStorage.setItem(SINCE_KEY, JSON.stringify({deviceId, at}))
  return at
}

const MOST_NOTIFIED = 500
const RECOUNT_MS = 10_000

const fromInbox = ({thread_root, event_id, ts, highlight}: InboxItemView): Reply[] =>
  thread_root === null ? [] : [{threadId: thread_root, eventId: event_id, at: ts, notifying: true, mention: highlight}]
const fromItem = (item: TimelineItemView): Reply[] => {
  const threadId = repliesTo(item)
  return threadId === null || item.event_id === null || item.is_own || !isMessage(item) ? [] : [{threadId, eventId: item.event_id, at: item.timestamp, notifying: false, mention: false}]
}

const fromSummary = (me: string) => ({event_id: threadId, thread_summary: summary}: TimelineItemView): Reply[] =>
  threadId === null || !summary?.latest_event_id || !summary.latest_timestamp || summary.latest_sender === me ? [] : [{threadId, eventId: summary.latest_event_id, at: summary.latest_timestamp, notifying: false, mention: false}]

type ById = ReadonlyMap<string, Reply>
const byId = (replies: readonly Reply[]): ById => new Map(replies.map(reply => [reply.eventId, reply]))
const sameKeys = (one: ById, other: ById) => one.size === other.size && [...one.keys()].every(id => other.has(id))

/**
 * Counts what's new in threads, for the room list and for each thread. The engine's counts for a room leave
 * threads out, and it counts in a thread only once the server knows how far you've read there.
 */
export const createThreadNews = (core: ChatCore, {since, readHere, changed}: {
  since: number
  readHere: (roomId: string, threadId: string) => ReadUpTo | undefined
  changed: (roomId: string) => void
}) => {
  const {timeline, notifications} = core.engine.rpc
  /** By room: what the engine would notify about, what's in the messages that are loaded, and the last in each thread the server listed. */
  const [notified, loaded, listed] = [new Map<string, ById>(), new Map<string, ById>(), new Map<string, ById>()]
  const news = new Map<string, ReadonlyMap<string, News>>()
  const busy = new Map<string, {again: boolean}>()
  let stopped = false

  /** In this order, because only the engine's own list says what to notify about. */
  const repliesIn = (roomId: string): ById => new Map([listed, loaded, notified].flatMap(known => [...(known.get(roomId) ?? [])]))

  const count = async (roomId: string): Promise<ReadonlyMap<string, News>> => {
    const byThread = Map.groupBy(repliesIn(roomId).values(), ({threadId}) => threadId)
    if (!byThread.size) return new Map()
    const {threads} = await timeline.unreadDiagnostics({room_id: roomId, thread_roots: [...byThread.keys()]})
    return new Map([...byThread].flatMap(([threadId, replies]) => {
      const known = threads.find(({root_event_id}) => root_event_id === threadId)
      const here = readHere(roomId, threadId)
      const tally = (after: number): News => {
        const later = replies.filter(({at}) => at > after)
        return {unread: later.length, notifying: later.filter(({notifying}) => notifying).length, mentions: later.filter(({mention}) => mention).length}
      }
      const counted: News = known && known.receipt_event_id !== null ? {unread: known.unread, notifying: known.notifying, mentions: known.highlight} : tally(since)
      // The server's answer to what was read here takes a while.
      const left = here?.at ? tally(here.at) : counted
      const result = {unread: Math.min(counted.unread, left.unread), notifying: Math.min(counted.notifying, left.notifying), mentions: Math.min(counted.mentions, left.mentions)}
      return result.unread > 0 ? [[threadId, result] as const] : []
    }))
  }

  const refresh = (roomId: string): void => {
    const running = busy.get(roomId)
    if (running) return void (running.again = true)
    const mine = {again: false}
    busy.set(roomId, mine)
    void count(roomId).then(counted => {
      if (stopped || JSON.stringify([...counted]) === JSON.stringify([...(news.get(roomId) ?? [])])) return
      news.set(roomId, counted)
      changed(roomId)
    }).catch(error => console.warn('Couldn’t count what’s new in threads', error)).finally(() => {
      busy.delete(roomId)
      if (mine.again && !stopped) refresh(roomId)
    })
  }

  const learn = (from: Map<string, ById>, roomId: string, replies: ById) => {
    const before = from.get(roomId)
    from.set(roomId, replies)
    if (!sameKeys(before ?? new Map(), replies)) refresh(roomId)
  }

  const readInbox = async () => {
    const {items} = await notifications.inbox({filter: 'threads', include_read: true, limit: MOST_NOTIFIED})
    const others = Map.groupBy(items.filter(({sender}) => sender !== core.userId), ({room_id}) => room_id)
    // Those that had some before too: the last one may have been deleted.
    for (const roomId of new Set([...notified.keys(), ...others.keys()])) learn(notified, roomId, byId((others.get(roomId) ?? []).flatMap(fromInbox)))
  }
  let inboxAsked: Promise<void> | null = null
  const refreshInbox = () => {
    inboxAsked = (inboxAsked ?? Promise.resolve()).then(readInbox).catch(error => console.warn('Couldn’t look for new replies in threads', error))
  }
  /** Another device may have read some. The engine knows, but doesn't say. */
  const recount = () => document.visibilityState === 'visible' && news.forEach((threads, roomId) => threads.size > 0 && refresh(roomId))
  const stopListening = core.engine.onEvent(event => event.type === 'inbox_changed' && refreshInbox())
  const recounting = setInterval(recount, RECOUNT_MS)
  document.addEventListener('visibilitychange', recount)
  refreshInbox()

  const of = (roomId: string, threadId: string): News => news.get(roomId)?.get(threadId) ?? NONE
  const inRoom = (roomId: string): News => [...(news.get(roomId)?.values() ?? [])].reduce((sum, one) =>
    ({unread: sum.unread + one.unread, notifying: sum.notifying + one.notifying, mentions: sum.mentions + one.mentions}), NONE)

  const summaries = new WeakMap<RoomSummary, {news: ReadonlyMap<string, News>; summary: RoomSummary}>()
  return {
    of, inRoom, refresh,
    /** What a room has loaded now. */
    learnLoaded: (roomId: string, items: readonly TimelineItemView[]) => learn(loaded, roomId, byId(items.flatMap(fromItem))),
    /** First messages of threads, from the server. */
    learnListed: (roomId: string, roots: readonly TimelineItemView[]) => learn(listed, roomId, new Map([...(listed.get(roomId) ?? []), ...byId(roots.flatMap(fromSummary(core.userId)))])),
    /** The last message in each thread that has something new. */
    newest: (roomId: string): {threadId: string; eventId: string; at: number}[] => {
      const threads = news.get(roomId)
      if (!threads?.size) return []
      return [...Map.groupBy(repliesIn(roomId).values(), ({threadId}) => threadId)].filter(([threadId]) => threads.has(threadId))
        .map(([, replies]) => replies.reduce((last, reply) => (reply.at >= last.at ? reply : last)))
    },
    /** The same summary with what's new in its threads. The same object as long as nothing changes. */
    addTo: (room: RoomSummary): RoomSummary => {
      const threads = news.get(room.id)
      if (!threads?.size) return room
      const before = summaries.get(room)
      if (before?.news === threads) return before.summary
      const {unread, notifying, mentions} = inRoom(room.id)
      const summary = {...room, unread: room.unread + notifying, mentions: room.mentions + mentions, quietNews: room.quietNews || unread > 0}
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

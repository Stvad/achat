import type {Engine} from '@/engine/engine'
import type {InboxItemView, SubscriptionId, TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {applyDiffs} from './diffs'
import {follow, type Followed} from './follow'

// Threads and what notified can be asked for in one engine, and in the next (#1108) only followed. This is the one place that
// knows, so that either can be live. Once nobody would go back to the one that's asked, its half can go.

type Page<Item> = {items: Item[]; has_more: boolean}
interface ThreadsStatus {loading: boolean; failed: boolean; has_more: boolean}
/** As each engine's `protocol.ts` has them. They're written out here because only one of them is there at a time. */
interface Calls {
  notifications: {
    inbox(params: {filter: 'all' | 'threads'; include_read: boolean; limit: number; room_id?: string}): Promise<Page<InboxItemView>>
  } | {
    subscribeInbox(params: {filter: 'all'; include_read: boolean; limit: number}): Promise<{subscription: SubscriptionId; items: InboxItemView[]; status: {failed: boolean}}>
  }
  timeline: {
    listThreads(params: {room_id: string; from: string | null}): Promise<{roots: TimelineItemView[]; next_batch: string | null}>
  } | {
    subscribeThreads(params: {room_id: string; previews: 'none'}): Promise<{subscription: SubscriptionId; roots: TimelineItemView[]; status: ThreadsStatus}>
    loadThreads(params: {subscription: SubscriptionId; more: boolean}): Promise<unknown>
  }
}
type News = {type: 'inbox_changed'}
  | {type: 'inbox_view_diff'; diffs: VectorDiff<InboxItemView>[]; status: {failed: boolean}}
  | {type: 'threads_view_diff'; change: {roots: VectorDiff<TimelineItemView>[]; status: ThreadsStatus}}
  | {type: 'any other'}
const callsOf = ({rpc}: Engine) => rpc as unknown as Calls
const newsOf = (event: object) => event as News

/** First messages of a room's threads, the most recently answered first. */
export interface Roots {
  roots: readonly TimelineItemView[]
  /** Reads the next page. Null after the last. */
  more: (() => Promise<Roots>) | null
}

/** Asks the server. */
export const listThreads = (engine: Engine, roomId: string): Promise<Roots> => {
  const {timeline} = callsOf(engine)
  if (!('listThreads' in timeline)) return followedPage(engine, timeline, roomId, 1, new Set())
  const pageFrom = async (from: string | null): Promise<Roots> => {
    const {roots, next_batch: next} = await timeline.listThreads({room_id: roomId, from})
    return {roots, more: next === null || next === from ? null : () => pageFrom(next)}
  }
  return pageFrom(null)
}

/** Nobody says when a list isn't looked at any more, and the engine asks the server again and again for one that it keeps. So each
 *  page is read by itself, with those before it. `known` are the threads that were on these. */
const followedPage = async (engine: Engine, timeline: Extract<Calls['timeline'], {loadThreads: unknown}>, roomId: string, pages: number, known: ReadonlySet<string>, isAgain = false): Promise<Roots> => {
  const roots: TimelineItemView[] = []
  let status: ThreadsStatus = {loading: false, failed: false, has_more: false}
  let loaded = () => {}
  const followed = follow(engine, () => timeline.subscribeThreads({room_id: roomId, previews: 'none'}), answer => {
    roots.push(...answer.roots)
    status = answer.status
  }, event => {
    const news = newsOf(event)
    if (news.type !== 'threads_view_diff') return
    applyDiffs(roots, news.change.roots)
    const wasLoading = status.loading
    status = news.change.status
    if (wasLoading && !status.loading) loaded()
  })
  try {
    const subscription = await followed.started
    if (status.failed) {
      // Only this says why, and for how long the server wants to be left alone.
      await timeline.loadThreads({subscription, more: false})
      if (isAgain) throw new Error('The server doesn’t list the threads.')
      return await followedPage(engine, timeline, roomId, pages, known, true)
    }
    for (let page = 1; page < pages && status.has_more; page++) {
      // The answer can come before the event with what it has brought.
      const isHere = new Promise<void>(resolve => { loaded = resolve })
      await timeline.loadThreads({subscription, more: true})
      await isHere
    }
  } finally {
    followed.stop()
  }
  const isNew = ({event_id, id}: TimelineItemView) => !known.has(event_id ?? id)
  const found = roots.filter(isNew)
  const all = new Set([...known, ...found.map(({event_id, id}) => event_id ?? id)])
  // Some servers never say that it was the last one.
  return {roots: found, more: status.has_more && (pages === 1 || found.length) ? () => followedPage(engine, timeline, roomId, pages + 1, all) : null}
}

/** Of the newest. */
const [MOST_IN_THREADS, MOST_IN_ROOM] = [500, 100]
/** The engine keeps 5000. It counts rooms here, and with fewer of them it would leave out some of each room. */
const ALL = 2 ** 32 - 1

/** What the engine has noted that notified, also what was read since. */
export interface Notified {
  /** In threads, of all rooms. */
  inThreads(): Promise<readonly InboxItemView[]>
  inRoom(roomId: string): Promise<readonly InboxItemView[]>
  onChange(act: () => void): () => void
}

export const createNotified = ({engine, onDispose}: Pick<ChatCore, 'engine' | 'onDispose'>): Notified => {
  const {notifications} = callsOf(engine)
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(act => act())
  const onChange = (act: () => void) => {
    listeners.add(act)
    return () => void listeners.delete(act)
  }
  if ('inbox' in notifications) {
    onDispose(engine.onEvent(event => { if (newsOf(event).type === 'inbox_changed') tell() }))
    return {
      onChange,
      inThreads: async () => {
        // Those the engine takes for unread by themselves too, or many read ones could leave no place for them.
        const found = await Promise.all([true, false].map(include_read => notifications.inbox({filter: 'threads', include_read, limit: MOST_IN_THREADS})))
        return found.flatMap(({items}) => items)
      },
      inRoom: async roomId => (await notifications.inbox({filter: 'all', include_read: true, limit: MOST_IN_ROOM, room_id: roomId})).items,
    }
  }

  const items: InboxItemView[] = []
  let isKnown = false
  let followed: Followed | null = null
  /** Once for all that's asked here: the engine reads everything again for each that follows, whenever something notifies. */
  const begin = () => {
    const mine = follow(engine, () => notifications.subscribeInbox({filter: 'all', include_read: true, limit: ALL}), answer => {
      items.splice(0, items.length, ...answer.items)
      isKnown = !answer.status.failed
    }, event => {
      const news = newsOf(event)
      if (news.type !== 'inbox_view_diff') return
      applyDiffs(items, news.diffs)
      // It also fails when the server can't be asked for older ones, and then what's here still holds.
      const isNews = news.diffs.length > 0 || (!isKnown && !news.status.failed)
      isKnown ||= isNews
      if (isNews) tell()
    })
    mine.started.catch(() => { if (followed === mine) followed = null })
    return mine
  }
  onDispose(() => followed?.stop())
  const all = async () => {
    followed ??= begin()
    await followed.started
    if (!isKnown) throw new Error('The engine couldn’t read what notified')
    return items
  }
  return {
    onChange,
    inThreads: async () => (await all()).filter(({thread_root}) => thread_root !== null),
    inRoom: async roomId => (await all()).filter(({room_id}) => room_id === roomId).slice(0, MOST_IN_ROOM),
  }
}

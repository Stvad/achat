import type {InboxItemView, TimelineItemView} from '@/engine/generated/protocol'
import {fakeEngine} from './engine.testing'

type Given = Parameters<typeof fakeEngine>[0]
type Ask<Params, Answer> = (params: Params) => Promise<Answer>
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

/** The stand-in that's given `inbox` and `listThreads`, as the next engine has them (Sable's `inbox_view.rs` and `thread_list_view.rs`):
 *  followed instead of asked for. `inbox_changed` is how a test says that something has notified. */
export const fakeNextEngine = (rpc: Given) => {
  const {inbox = async () => ({items: []}), ...notifications} = (rpc.notifications ?? {}) as {inbox?: Ask<object, {items: InboxItemView[]}>}
  const {listThreads, unsubscribe = async () => null, ...timeline} = (rpc.timeline ?? {}) as {
    listThreads?: Ask<{room_id: string; from: string | null}, {roots: TimelineItemView[]; next_batch: string | null}>
    unsubscribe?: Ask<{subscription: number}, unknown>
  }
  let last = 1_000_000
  const open = new Set<number>()
  const inboxes = new Map<number, {items: readonly InboxItemView[]; failed: boolean; reads: number; isReading: boolean}>()
  const lists = new Map<number, {roomId: string; roots: TimelineItemView[]; next: string | null; failed: boolean}>()
  const begin = () => {
    open.add(++last)
    return last
  }
  const read = () => inbox({filter: 'all', include_read: true})

  /** After a failure it tries again once it syncs again. */
  const renew = async (subscription: number) => {
    const now = inboxes.get(subscription)
    if (!now) return
    const mine = ++now.reads
    now.isReading = true
    const items = await read().then(({items}) => structuredClone(items), () => null)
    if (now.reads !== mine || !open.has(subscription)) return
    const before = {...now}
    Object.assign(now, items ? {items, failed: false} : {failed: true})
    const diffs = same(before.items, now.items) ? [] : [{op: 'reset', values: now.items}]
    if (diffs.length || before.failed !== now.failed) fake.emit({type: 'inbox_view_diff', subscription, diffs, status: {has_more: false, checking: false, checked: true, failed: now.failed}})
    now.isReading = !items
    if (!items) setTimeout(() => void renew(subscription), 1000)
  }

  const fake = fakeEngine({
    ...rpc,
    notifications: {
      ...notifications,
      subscribeInbox: async () => {
        const subscription = begin()
        const items = await read().then(({items}) => structuredClone(items), () => null)
        inboxes.set(subscription, {items: items ?? [], failed: !items, reads: 0, isReading: true})
        // What changed during the first read comes after it.
        void Promise.resolve().then(() => renew(subscription))
        return {subscription, items: items ?? [], status: {has_more: false, checking: true, checked: false, failed: !items}}
      },
    },
    timeline: {
      ...timeline,
      unsubscribe: async (params: {subscription: number}) => {
        if (params.subscription <= 1_000_000) return unsubscribe(params)
        open.delete(params.subscription)
        inboxes.delete(params.subscription)
        lists.delete(params.subscription)
        return null
      },
      ...(listThreads && {
        subscribeThreads: async ({room_id: roomId}: {room_id: string}) => {
          const subscription = begin()
          const page = await listThreads({room_id: roomId, from: null}).catch(() => null)
          lists.set(subscription, {roomId, roots: page?.roots ?? [], next: page?.next_batch ?? null, failed: !page})
          return {subscription, roots: page?.roots ?? [], status: {loading: false, failed: !page, has_more: !!page?.next_batch}}
        },
        loadThreads: async ({subscription, more}: {subscription: number; more: boolean}) => {
          const list = lists.get(subscription)
          if (!list) throw new Error('unknown_subscription')
          if (more && list.next === null) return null
          const tell = (loading: boolean, diffs: object[] = []) =>
            fake.emit({type: 'threads_view_diff', subscription, change: {roots: diffs, latest: [], unread: null, receipts: null, status: {loading, failed: list.failed, has_more: list.next !== null}}})
          list.failed = false
          tell(true)
          try {
            const {roots, next_batch: next} = await listThreads({room_id: list.roomId, from: more ? list.next : null})
            Object.assign(list, {next})
            // It can tell of this later than it answers.
            setTimeout(() => tell(false, [{op: 'append', values: roots}]))
          } catch (error) {
            list.failed = true
            tell(false)
            throw error
          }
          return null
        },
      }),
    },
  })
  const emit = (event: object) => {
    if ((event as {type: string}).type === 'inbox_changed') [...inboxes.keys()].forEach(subscription => void renew(subscription))
    else fake.emit(event)
  }
  return {
    ...fake, emit,
    /** The subscriptions of these two kinds that weren't ended. */
    open,
    /** It has noted something that it hasn't told of yet. */
    isReading: () => [...inboxes.values()].some(({isReading}) => isReading),
  }
}

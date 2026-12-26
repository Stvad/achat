import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import type {CoreEvent, RoomListItemView, TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {createEngineChat, toMessage} from './engineChat'
import {isShown, toRoom} from './rooms'

// The engine sends its lists as a first state and then as changes, some before the first state has
// arrived. However it does that, what achat shows is what the engine has, and the last change is
// always announced.

const ME = '@me:x'
const item = (id: string, version: number, hidden: boolean): TimelineItemView => ({
  id, row: 'message', event_id: `$${id}`, transaction_id: null, sender: '@b:x', sender_name: 'Bea', sender_name_ambiguous: false, is_own: false, timestamp: version,
  reactions: [], send_state: null, shield: null, content: hidden ? {kind: 'redacted'} : {kind: 'message', msgtype: 'text', body: `${id} ${version}`},
} as unknown as TimelineItemView)
const room = (id: string, version: number, hidden: boolean): RoomListItemView => ({
  room_id: `!${id}`, display_name: `${id} ${version}`, display_avatar_url: null, state: hidden ? 'left' : 'joined', room_kind: 'room', is_direct: false, direct_targets: [], tags: [],
  encrypted: true, counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, latest_event: null, unread: 0,
} as unknown as RoomListItemView)

/** What happens to the engine's list. Places are shares of its length, so that each fits whatever came before. */
const change = fc.record({
  op: fc.constantFrom<VectorDiff<unknown>['op']>('append', 'clear', 'push_front', 'push_back', 'pop_front', 'pop_back', 'insert', 'set', 'set', 'remove', 'truncate', 'reset'),
  place: fc.double({min: 0, max: 1, noNaN: true, maxExcluded: true}),
  hidden: fc.array(fc.boolean(), {minLength: 1, maxLength: 4}),
})
type Change = typeof change extends fc.Arbitrary<infer T> ? T : never

/** The engine's own list: says how each change is sent. Written on its own, copying instead of changing in place. */
class Source<T> {
  list: readonly T[] = []
  private count = 0
  constructor(private readonly make: (id: string, version: number, hidden: boolean) => T, private readonly idOf: (value: T) => string) {}

  private fresh = (hidden: boolean) => this.make(`n${++this.count}`, this.count, hidden)

  apply({op, place, hidden}: Change): VectorDiff<T>[] {
    const {list} = this
    const index = Math.floor(place * list.length)
    const values = () => hidden.map(this.fresh)
    const to = (next: readonly T[], diff: VectorDiff<T>) => {
      this.list = next
      return [diff]
    }
    if (op === 'clear') return to([], {op})
    if (op === 'append') { const more = values(); return to(list.concat(more), {op, values: more}) }
    if (op === 'reset') { const all = values(); return to(all, {op, values: all}) }
    if (op === 'push_front') { const value = this.fresh(hidden[0]); return to([value, ...list], {op, value}) }
    if (op === 'push_back') { const value = this.fresh(hidden[0]); return to([...list, value], {op, value}) }
    if (op === 'insert') {
      const [value, at] = [this.fresh(hidden[0]), Math.floor(place * (list.length + 1))]
      return to([...list.slice(0, at), value, ...list.slice(at)], {op, index: at, value})
    }
    if (!list.length) return []
    if (op === 'pop_front') return to(list.slice(1), {op})
    if (op === 'pop_back') return to(list.slice(0, -1), {op})
    if (op === 'remove') return to(list.filter((_, i) => i !== index), {op, index})
    if (op === 'truncate') return to(list.slice(0, index), {op, length: index})
    // The same one again, changed.
    const value = this.make(this.idOf(list[index]).replace(/^!/, ''), ++this.count, hidden[0])
    return to(list.map((old, i) => (i === index ? value : old)), {op: 'set', index, value})
  }
}

const step = fc.oneof(
  {weight: 8, arbitrary: fc.record({to: fc.constantFrom('rooms', 'a', 'b'), changes: fc.array(change, {minLength: 1, maxLength: 4})})},
  {weight: 2, arbitrary: fc.record({to: fc.constantFrom('rooms', 'a', 'b'), answers: fc.constant(true)})},
  {weight: 2, arbitrary: fc.record({look: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f')})},
  {weight: 3, arbitrary: fc.record({wait: fc.nat(400)})},
)

fuzz('shows exactly the rooms and messages the engine has, whatever order it hears about them in', 150, fc.asyncProperty(
  fc.array(step, {maxLength: 40}), async steps => {
    vi.useFakeTimers()
    try {
      const listeners = new Set<(event: CoreEvent) => void>()
      const emit = (event: object) => [...listeners].forEach(listener => listener(event as CoreEvent))
      let subscriptions = 0
      interface Feed<T> {source: Source<T>; subscription: number; answer: (() => void) | null}
      const rooms: Feed<RoomListItemView> = {source: new Source(room, ({room_id}) => room_id), subscription: 0, answer: null}
      const timelines = new Map<string, Feed<TimelineItemView>>()
      const engine = {
        onEvent: (listener: (event: CoreEvent) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        rpc: {timeline: {
          subscribeRoomList: () => new Promise(resolve => {
            rooms.subscription = ++subscriptions
            rooms.answer = () => resolve({subscription: rooms.subscription})
          }),
          subscribe: ({room_id}: {room_id: string}) => new Promise(resolve => {
            const known = timelines.get(room_id)
            const feed: Feed<TimelineItemView> = {source: known?.source ?? new Source(item, ({id}) => id), subscription: ++subscriptions, answer: null}
            const items = feed.source.list
            feed.answer = () => resolve({subscription: feed.subscription, items})
            timelines.set(room_id, feed)
          }),
          unsubscribe: async () => null,
        }},
      } as unknown as Engine

      const chat = createEngineChat(engine, {userId: ME, deviceId: 'D'})
      let heard: {rooms: unknown; a: unknown} | null = null
      const look = () => ({rooms: chat.rooms(), a: chat.messages('a')})
      chat.messages('b')
      heard = look()
      chat.subscribe(() => { heard = look() })

      for (const each of steps) {
        if ('wait' in each) await vi.advanceTimersByTimeAsync(each.wait)
        else if ('look' in each) chat.messages(each.look)
        else if ('answers' in each) (each.to === 'rooms' ? rooms : timelines.get(each.to)!).answer?.()
        else if (each.to === 'rooms') emit({type: 'room_list_diff', subscription: rooms.subscription, diffs: each.changes.flatMap(one => rooms.source.apply(one))})
        else {
          const {source, subscription} = timelines.get(each.to)!
          emit({type: 'timeline_diff', subscription, diffs: each.changes.flatMap(one => source.apply(one))})
        }
      }
      rooms.answer!()
      timelines.forEach(({answer}) => answer!())
      await vi.advanceTimersByTimeAsync(1000)

      const expected = {
        rooms: rooms.source.list.filter(isShown).map(toRoom),
        a: timelines.get('a')!.source.list.flatMap(one => toMessage(one, 'a', ME) ?? []),
      }
      expect(look()).toEqual(expected)
      expect(heard).toEqual(expected)
      for (const {id} of expected.rooms) expect(chat.room(id)).toEqual(expected.rooms.find(one => one.id === id))
      chat.dispose()
    } finally {
      vi.useRealTimers()
    }
  }))

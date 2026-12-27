import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createUnreadReactions} from './unreadReactions'

const ROOM = '!r:x'
let sent = 0
const reaction = (at: number, over: object = {}) => ({event_id: `$${sent++}`, type: 'm.reaction', sender: '@ann:x', origin_server_ts: at, content: {'dev.achat.reacts_to': '@me:x'}, ...over})
type Counts = [unread: number, notifying: number, highlight?: number]

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** What was read last was sent at 10. All `reactions` notified, but for those that are `quiet`. */
const start = (reactions: unknown[], {quiet = [], notify = 'all'}: {quiet?: unknown[]; notify?: 'all' | 'mentions'} = {}) => {
  const state = {reactions, noted: reactions, readAt: 10, local: null as Counts | null, wait: async () => {}}
  let now: Counts = [0, 0]
  const events = vi.fn(async () => {
    await state.wait()
    return [...state.reactions, ...quiet]
  })
  const {engine, emit} = fakeEngine({
    notifications: {inbox: async () => ({items: state.noted, has_more: false})},
    timeline: {
      events, eventSource: async () => ({source: JSON.stringify({origin_server_ts: state.readAt})}),
      unreadDiagnostics: async () => {
        const [unread, notifying, highlight = 0] = state.local ?? now
        return {main: {receipt_event_id: '$read', unread, notifying, highlight}, threads: []}
      },
    },
  })
  const changed = vi.fn()
  const unread = createUnreadReactions({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, changed)
  /** The engine lists the room anew. */
  const list = (...counts: Counts) => {
    now = counts
    const [messages, notifying, highlight = 0] = counts
    const view = {room_id: ROOM, counts: {unread: messages, notifying, highlight, marked: false}, notification: {room: null, default: notify}} as RoomListItemView
    const summary = {id: ROOM, unread: notifying, unreadInRoom: notifying, unreadReactions: 0} as RoomSummary
    return () => unread.addTo(view, summary)
  }
  const numbers = ({unread, unreadInRoom, unreadReactions}: RoomSummary) => {
    expect(unreadInRoom).toBe(unread)
    return [unread, unreadReactions]
  }
  /** At first, and once it was looked at. */
  const shows = async (...counts: Counts) => {
    const read = list(...counts)
    const first = numbers(read())
    await vi.advanceTimersByTimeAsync(0)
    return [first, numbers(read())]
  }
  return {shows, list, numbers, state, events, changed, emit}
}

it('takes reactions to one’s messages out of what’s unread, once it knows of them', async () => {
  expect(await start([reaction(5), reaction(11), reaction(12)]).shows(1, 3)).toEqual([[3, 0], [1, 2]])
})

it('also where the server has counted them as messages', async () => {
  const {shows, state} = start([reaction(11)])
  state.local = [2, 3]
  expect(await shows(3, 3)).toEqual([[3, 0], [2, 1]])
})

it('never takes one off that didn’t notify, or a message or a call would be hidden', async () => {
  const quiet = [reaction(11), reaction(12)]
  expect(await start([], {quiet}).shows(1, 1), 'a message').toEqual([[1, 0], [1, 0]])
  expect(await start([], {quiet}).shows(0, 1), 'a call').toEqual([[1, 0], [1, 0]])
})

it('never takes off more than can be there beside messages and mentions, whatever the time of a reaction', async () => {
  expect(await start([reaction(99)]).shows(1, 1), 'one that was read, from a server whose clock is ahead').toEqual([[1, 0], [1, 0]])
  expect(await start([reaction(11), reaction(12)], {notify: 'mentions'}).shows(5, 2, 1)).toEqual([[2, 0], [1, 1]])
})

it('leaves a call among what’s new, from the first moment', async () => {
  expect(await start([reaction(5)]).shows(0, 1)).toEqual([[1, 0], [1, 0]])
})

it('goes only by those to this person that are still there', async () => {
  const others = [
    reaction(11, {sender: '@me:x'}), reaction(12, {content: {'dev.achat.reacts_to': '@bob:x'}}), reaction(13, {content: {}}), reaction(14, {unsigned: {redacted_because: {}}}), reaction(15, {content: null}),
  ]
  expect((await start(others).shows(0, 2))[1]).toEqual([2, 0])
  expect((await start([], {quiet: [null, 'x']}).shows(0, 2))[1]).toEqual([2, 0])
})

it('keeps what it knows while it looks again, but not where that would hide a message', async () => {
  const {shows, state} = start([reaction(11)])
  expect((await shows(0, 1))[1]).toEqual([0, 1])
  expect(await shows(1, 2)).toEqual([[1, 1], [1, 1]])
  state.readAt = 20
  expect(await shows(1, 1), 'all was read elsewhere, and somebody wrote').toEqual([[1, 0], [1, 0]])
})

it('looks again whenever the engine lists the room anew, also with the same numbers', async () => {
  // A program's message, which doesn't notify, and a reaction. Then both are read, and a message comes.
  const {shows, state} = start([reaction(11)], {notify: 'mentions'})
  expect((await shows(1, 1))[1]).toEqual([0, 1])
  state.readAt = 20
  expect((await shows(1, 1))[1]).toEqual([1, 0])
})

it('gives the same object until something changes, and forgets once all is read', async () => {
  const {list, numbers, events, changed} = start([reaction(11)])
  const read = list(0, 1)
  read()
  await vi.advanceTimersByTimeAsync(0)
  expect([read(), changed.mock.calls.length, events.mock.calls.length]).toEqual([read(), 1, 1])
  expect(read()).toBe(read())
  expect(numbers(list(0, 0)())).toEqual([0, 0])
  expect(numbers(list(0, 1)())).toEqual([1, 0])
})

it('hears of what the engine notes later', async () => {
  const {list, numbers, state, emit} = start([reaction(11)])
  const {noted} = state
  state.noted = []
  const read = list(0, 1)
  read()
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toEqual([1, 0])
  state.noted = noted
  emit({type: 'inbox_changed'})
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toEqual([0, 1])
})

it('shows what the engine says if it can’t look, or only gets an answer that’s too old', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {shows, list, numbers, state, events} = start([reaction(11)])
  events.mockRejectedValueOnce(new Error('closed'))
  expect((await shows(0, 1))[1]).toEqual([1, 0])
  const slow = Promise.withResolvers<void>()
  state.wait = () => slow.promise
  list(0, 1)()
  state.wait = async () => {}
  state.readAt = 20
  const read = list(1, 1)
  read()
  slow.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toEqual([1, 0])
})

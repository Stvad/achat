import {expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createUnreadReactions} from './unreadReactions'

const ROOM = '!r:x'
const reaction = (at: number, over: object = {}) => ({type: 'm.reaction', sender: '@ann:x', origin_server_ts: at, content: {'dev.achat.reacts_to': '@me:x'}, ...over})

/** What was read last was sent at 10. */
const start = (reactions: unknown[]) => {
  const state = {reactions, readAt: 10}
  const events = vi.fn(async () => state.reactions)
  const {engine} = fakeEngine({timeline: {
    events, unreadDiagnostics: async () => ({main: {receipt_event_id: '$read'}, threads: []}), eventSource: async () => ({source: JSON.stringify({origin_server_ts: state.readAt})}),
  }})
  const changed = vi.fn()
  const unread = createUnreadReactions({engine, userId: '@me:x'} as unknown as ChatCore, changed)
  const summaries = new Map<string, RoomSummary>()
  /** By the engine's counts. */
  const now = (messages: number, notifying: number, highlight = 0) => {
    const key = `${messages} ${notifying} ${highlight}`
    if (!summaries.has(key)) summaries.set(key, {id: ROOM, unread: notifying, unreadInRoom: notifying, unreadReactions: 0} as RoomSummary)
    return unread.addTo({room_id: ROOM, counts: {unread: messages, notifying, highlight, marked: false}} as RoomListItemView, summaries.get(key)!)
  }
  const numbers = (...counts: [number, number, number?]) => {
    const {unread, unreadInRoom, unreadReactions} = now(...counts)
    expect(unreadInRoom).toBe(unread)
    return [unread, unreadReactions]
  }
  const settled = (times = 1) => vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(times))
  return {now, numbers, settled, state, events}
}

it('counts reactions to one’s messages apart from messages, from the first moment', async () => {
  const {numbers, settled} = start([reaction(5), reaction(11), reaction(12)])
  expect(numbers(1, 3)).toEqual([1, 2])
  await settled()
  expect(numbers(1, 3)).toEqual([1, 2])
})

it('also where the engine counts them as messages', async () => {
  const {numbers, settled} = start([reaction(11)])
  numbers(3, 3)
  await settled()
  expect(numbers(3, 3)).toEqual([2, 1])
})

it('leaves calls and mentions among what’s new', async () => {
  const {numbers, settled} = start([reaction(5)])
  numbers(0, 1)
  await settled()
  expect(numbers(0, 1), 'a call').toEqual([1, 0])
  const mentioned = start([reaction(11), reaction(12)])
  mentioned.numbers(1, 2, 1)
  await mentioned.settled()
  expect(mentioned.numbers(1, 2, 1)).toEqual([1, 1])
})

it('goes only by those to this person that are still there', async () => {
  const {numbers, settled} = start([
    reaction(11, {sender: '@me:x'}), reaction(12, {content: {'dev.achat.reacts_to': '@bob:x'}}), reaction(13, {content: {}}), reaction(14, {unsigned: {redacted_because: {}}}), null, reaction(15, {content: null}),
  ])
  numbers(2, 2)
  await settled()
  expect(numbers(2, 2)).toEqual([2, 0])
})

it('keeps what it knows while it looks again, looks once for the same counts, and forgets once all is read', async () => {
  const {now, numbers, settled, state, events} = start([reaction(11)])
  numbers(0, 1)
  await settled()
  expect(numbers(1, 2)).toEqual([1, 1])
  await settled(2)
  expect(now(1, 2)).toBe(now(1, 2))
  expect(events).toHaveBeenCalledTimes(2)
  state.readAt = 20
  expect(numbers(0, 0)).toEqual([0, 0])
  expect(numbers(1, 1)).toEqual([1, 0])
})

it('shows what the engine says if it can’t look', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {numbers, settled, events} = start([])
  events.mockRejectedValue(new Error('closed'))
  numbers(0, 1)
  await settled()
  expect(numbers(0, 1)).toEqual([1, 0])
})

import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {createNotified} from './bothEngines'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createUnreadReactions} from './unreadReactions'

const ROOM = '!r:x'
let sent = 0
const reaction = (at: number, over: object = {}) => ({event_id: `$${sent++}`, type: 'm.reaction', sender: '@ann:x', origin_server_ts: at, content: {'m.relates_to': {event_id: '$mine'}, 'dev.achat.reacts_to': '@me:x'}, ...over})
const call = (at: number) => ({event_id: `$${sent++}`, type: 'm.call.invite', sender: '@ann:x', origin_server_ts: at, content: {}})
type Counts = [unread: number, notifying: number, highlight?: number]

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** What was read last was sent at 10. All `reactions` notified, but for those that are `quiet`. */
const start = (reactions: unknown[], {quiet = [], calls = [], notify = 'all'}: {quiet?: unknown[]; calls?: unknown[]; notify?: 'all' | 'mentions'} = {}) => {
  const state = {reactions, noted: reactions, readAt: 10, local: null as Counts | null, wait: async () => {}}
  let now: Counts = [0, 0]
  const events = vi.fn(async ({event_type: type}: {event_type: string}) => {
    await state.wait()
    return type === 'm.reaction' ? [...state.reactions, ...quiet] : type === 'm.call.invite' ? calls : []
  })
  const {engine, emit} = fakeEngine({
    notifications: {inbox: async () => ({items: state.noted.map(event => ({...event as object, ts: (event as {origin_server_ts?: number}).origin_server_ts, thread_root: null})), has_more: false})},
    timeline: {
      events, eventSource: async () => ({source: JSON.stringify({origin_server_ts: state.readAt})}),
      unreadDiagnostics: async () => {
        const [unread, notifying, highlight = 0] = state.local ?? now
        return {main: {receipt_event_id: '$read', unread, notifying, highlight}, threads: []}
      },
    },
  })
  const changed = vi.fn()
  const unread = createUnreadReactions({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, createNotified({engine, onDispose: () => {}}), changed)
  /** The engine lists the room anew. */
  const list = (...counts: Counts) => {
    now = counts
    const [messages, notifying, highlight = 0] = counts
    const view = {room_id: ROOM, counts: {unread: messages, notifying, highlight, marked: false}, notification: {room: null, default: notify}} as RoomListItemView
    const summary = {id: ROOM, unread: notifying, unreadInRoom: notifying, unreadReactions: []} as unknown as RoomSummary
    return () => unread.addTo(view, summary)
  }
  const numbers = ({unread, unreadInRoom}: RoomSummary) => {
    expect(unreadInRoom).toBe(unread)
    return unread
  }
  /** At first, and once it was looked at. */
  const shows = async (...counts: Counts) => {
    const read = list(...counts)
    const first = numbers(read())
    await vi.advanceTimersByTimeAsync(0)
    return [first, numbers(read())]
  }
  return {shows, list, numbers, state, events, changed, emit, isSettled: () => unread.isSettled(ROOM)}
}

it('takes reactions to one’s messages out of what’s unread, once it knows of them', async () => {
  expect(await start([reaction(5), reaction(11), reaction(12)]).shows(1, 3)).toEqual([3, 1])
})

it('also where the server has counted them as messages', async () => {
  const {shows, state} = start([reaction(11)])
  state.local = [2, 3]
  expect(await shows(3, 3)).toEqual([3, 2])
})

it('never takes one off that didn’t notify, or a message or a call would be hidden', async () => {
  const quiet = [reaction(11), reaction(12)]
  expect(await start([], {quiet}).shows(1, 1), 'a message').toEqual([1, 1])
  expect(await start([], {quiet}).shows(0, 1), 'a call').toEqual([1, 1])
})

it('never takes off more than can be there beside messages, calls and mentions, though one that was read can look new', async () => {
  // From a server whose clock is ahead.
  expect(await start([reaction(99)]).shows(1, 1)).toEqual([1, 1])
  expect(await start([reaction(99)], {calls: [call(11)]}).shows(0, 1)).toEqual([1, 1])
  expect(await start([reaction(11), reaction(12)], {calls: [call(5), call(13)]}).shows(1, 4)).toEqual([4, 2])
  expect(await start([reaction(11), reaction(12)], {notify: 'mentions'}).shows(5, 2, 1)).toEqual([2, 1])
})

it('doesn’t go below what’s left when the engine already knows of more than the list of rooms', async () => {
  const {shows, state} = start([reaction(11), reaction(12)])
  state.local = [1, 3]
  expect(await shows(1, 1)).toEqual([1, 1])
})

it('goes only by those to this person that are still there', async () => {
  const others = [
    reaction(11, {sender: '@me:x'}), reaction(12, {content: {'dev.achat.reacts_to': '@bob:x'}}), reaction(13, {content: {}}), reaction(14, {unsigned: {redacted_because: {}}}), reaction(15, {content: null}),
  ]
  expect(await start(others).shows(0, 2)).toEqual([2, 2])
  expect(await start([], {quiet: [null, 'x']}).shows(0, 2)).toEqual([2, 2])
})

it('says which messages they’re to, once that’s known', async () => {
  const to = (at: number, about: unknown) => reaction(at, {content: {'m.relates_to': {event_id: about}, 'dev.achat.reacts_to': '@me:x'}})
  const {list, isSettled} = start([to(5, '$old'), to(11, '$a'), to(12, '$b'), to(13, '$a'), to(14, 7)])
  const read = list(0, 4)
  read()
  expect(isSettled()).toBe(false)
  await vi.advanceTimersByTimeAsync(0)
  expect([read().unreadReactions, isSettled()]).toEqual([['$a', '$b'], true])
  list(1, 5)()
  expect(isSettled(), 'there can be another').toBe(false)
  expect([list(0, 0)().unreadReactions, isSettled()]).toEqual([[], true])
})

it('keeps the number while it looks again, but not where that would hide a message', async () => {
  const {shows, state} = start([reaction(11)])
  expect(await shows(0, 1)).toEqual([1, 0])
  expect(await shows(1, 2)).toEqual([1, 1])
  state.readAt = 20
  expect(await shows(1, 1), 'all was read elsewhere, and somebody wrote').toEqual([1, 1])
})

it('looks again whenever the engine lists the room anew, also with the same numbers', async () => {
  // A program's message, which doesn't notify, and a reaction. Then both are read, and a message comes.
  const {shows, state} = start([reaction(11)], {notify: 'mentions'})
  expect((await shows(1, 1))[1]).toBe(0)
  state.readAt = 20
  expect((await shows(1, 1))[1]).toBe(1)
})

it('gives the same object until something changes, and forgets once all is read', async () => {
  const {list, numbers, changed} = start([reaction(11)])
  const read = list(0, 1)
  expect(read()).toBe(read())
  await vi.advanceTimersByTimeAsync(0)
  expect(read()).toBe(read())
  expect(changed).toHaveBeenCalledOnce()
  expect(numbers(list(0, 0)())).toBe(0)
  expect(numbers(list(0, 1)())).toBe(1)
})

it('has nothing drawn again for messages alone, unless somebody waits to hear that it’s sure', async () => {
  const {list, changed, isSettled} = start([])
  const read = list(1, 1)
  const before = read()
  await vi.advanceTimersByTimeAsync(0)
  expect(read()).toBe(before)
  expect(changed).not.toHaveBeenCalled()
  const next = list(2, 2)
  next()
  expect(isSettled()).toBe(false)
  await vi.advanceTimersByTimeAsync(0)
  expect([changed.mock.calls.length, isSettled()]).toEqual([1, true])
})

it('isn’t sure while the engine counts more than it has noted, and a new reaction can be the reason', async () => {
  const reactions = [reaction(11), reaction(12)]
  const {shows, state, emit, isSettled} = start(reactions)
  state.noted = []
  await shows(0, 2)
  expect(isSettled(), 'or its notification would be taken down').toBe(false)
  state.noted = reactions.slice(0, 1)
  emit({type: 'inbox_changed'})
  await vi.advanceTimersByTimeAsync(0)
  expect(isSettled(), 'one is missing').toBe(false)
  state.noted = reactions
  emit({type: 'inbox_changed'})
  await vi.advanceTimersByTimeAsync(0)
  expect(isSettled()).toBe(true)
})

it('is sure once all new reactions are noted, though a message isn’t yet', async () => {
  const {shows, isSettled} = start([reaction(11)])
  expect(await shows(1, 2)).toEqual([2, 1])
  expect(isSettled()).toBe(true)
})

it('doesn’t take one that was taken back for the message that’s counted', async () => {
  const [gone, other] = [reaction(11, {unsigned: {redacted_because: {}}}), reaction(12)]
  const {shows, state, isSettled} = start([gone, other])
  state.noted = [gone]
  await shows(0, 1)
  expect(isSettled()).toBe(false)
})

it.each<[string, () => Parameters<typeof start>[1] & {noted: unknown[]}]>([
  ['a message that was deleted', () => ({noted: [{event_id: '$deleted', origin_server_ts: 11}]})],
  ['a call that was deleted', () => {
    const gone = {...call(11), unsigned: {redacted_because: {}}}
    return {calls: [gone], noted: [gone]}
  }],
  ['a call that didn’t notify', () => ({calls: [call(11)], notify: 'mentions', noted: []})],
])('doesn’t take %s for what’s counted while a new reaction isn’t noted', async (_, given) => {
  const {noted, ...rest} = given()
  const {shows, state, isSettled} = start([reaction(12)], rest)
  state.noted = noted
  await shows(0, 1)
  expect(isSettled()).toBe(false)
})

it('is sure about a reaction from before what was read last, though it was never noted', async () => {
  const {shows, isSettled} = start([], {quiet: [reaction(9)]})
  await shows(0, 1)
  expect(isSettled(), 'the engine counts one in a thread for good').toBe(true)
})

it('tells whoever waits only once it’s sure', async () => {
  const reactions = [reaction(11)]
  const {list, state, emit, changed, isSettled} = start(reactions)
  state.noted = []
  list(0, 1)()
  expect(isSettled()).toBe(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(changed).not.toHaveBeenCalled()
  state.noted = reactions
  emit({type: 'inbox_changed'})
  await vi.advanceTimersByTimeAsync(0)
  expect(changed).toHaveBeenCalledOnce()
})

it('is sure where a reaction didn’t notify, and all that’s counted is something else', async () => {
  const {shows, state, isSettled} = start([], {quiet: [reaction(11)]})
  state.noted = [{event_id: '$message', origin_server_ts: 12}]
  expect(await shows(1, 1)).toEqual([1, 1])
  expect(isSettled()).toBe(true)
})

it('hears of what the engine notes later', async () => {
  const {list, numbers, state, emit} = start([reaction(11)])
  const {noted} = state
  state.noted = []
  const read = list(0, 1)
  read()
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toBe(1)
  state.noted = noted
  emit({type: 'inbox_changed'})
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toBe(0)
})

it('shows what the engine says if it can’t look, or only gets an answer that’s too old', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {shows, list, numbers, state, events, isSettled} = start([reaction(11)])
  events.mockRejectedValueOnce(new Error('closed'))
  const failed = list(0, 1)
  failed()
  await vi.advanceTimersByTimeAsync(0)
  expect([numbers(failed()), isSettled()], 'and doesn’t claim to know').toEqual([1, false])
  expect((await shows(0, 1))[1]).toBe(0)
  const slow = Promise.withResolvers<void>()
  state.wait = () => slow.promise
  list(0, 1)()
  state.wait = async () => {}
  state.readAt = 20
  const read = list(1, 1)
  read()
  slow.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(numbers(read())).toBe(1)
})

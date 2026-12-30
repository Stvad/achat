import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {CoreEvent, RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createKeptReached, forgetReached} from './keptReached'
import {createKeptReceipts, forgetReceipts} from './keptReceipts'
import {createReached} from './reached'
import {seenBy} from './reading'
import {toRoom} from './rooms'

const [ROOM, ME, BEA] = ['!r:x', '@me:x', '@b:x']
const mine = (id: string, at: number, ...by: string[]) => item(id, {is_own: true, sender: ME, timestamp: at, read_by: by, read_timestamps: {}})
const hers = (id: string, at: number, over: object = {}) => item(id, {timestamp: at, read_by: [BEA], read_timestamps: {}, ...over})
const viewOf = (latest: object | null, over: object = {}) => ({
  room_id: ROOM, display_name: 'Bea', state: 'joined', is_direct: true, direct_targets: [BEA], tags: [], counts: {}, notification: {},
  latest_event: latest && {own: true, kind: 'text', body: 'x', timestamp: 1, event_id: '$last', ...latest}, ...over,
}) as unknown as RoomListItemView

beforeEach(() => localStorage.clear())
afterEach(() => void vi.useRealTimers())
/** `stored` is what the engine has of the room, and `open` what's loaded of it on the screen. */
const setUp = (view: RoomListItemView, stored: TimelineItemView[] = [], isSlow = false) => {
  const now = {view, stored, isListed: true, open: [] as TimelineItemView[], isOffline: false, events: null as readonly unknown[] | null}
  const endings: (() => void)[] = []
  const asked = Promise.withResolvers<void>()
  const subscribe = vi.fn(async () => {
    if (now.isOffline) throw new Error('offline')
    return {subscription: 1, items: now.stored, read_marker: null}
  })
  const unsubscribe = vi.fn(async () => null)
  const {engine, emit, tellOfReceipts} = fakeEngine({timeline: {subscribe, unsubscribe, events: async ({event_type: type}: {event_type: string}) => {
    if (isSlow) await asked.promise
    return type === 'm.reaction' ? now.events ?? [] : []
  }}})
  const changed = vi.fn()
  const reached = createReached({engine, userId: ME, rooms: () => (now.isListed ? [now.view] : []), onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore, {
    itemsIn: () => now.open, changed, learnAgain: () => reached.learn(ROOM, null, now.open),
    lastOf: ({latest_event: latest}) => (latest?.event_id ? {eventId: latest.event_id, own: latest.own} : null),
  })
  const summary = remembered(toRoom)
  const list = () => reached.addTo(now.view, summary(now.view))
  const settle = async () => {
    list()
    await new Promise(resolve => setTimeout(resolve))
    return list().previewRead
  }
  return {now, reached, changed, answer: asked.resolve, subscribe, unsubscribe, emit, list, settle, read: (personId: string, eventId = '$last', over: object = {}) => tellOfReceipts([{roomId: ROOM, personId, eventId, at: 50, threadId: null, ...over}]), end: () => endings.forEach(act => act())}
}

it('says in the list whether the other one has read the last message, also of a chat that isn’t open', async () => {
  const {now, list, settle, read, subscribe, unsubscribe} = setUp(viewOf({}), [mine('last', 7)])
  expect(list().previewRead, 'at first that’s all that’s sure').toBe(false)
  expect(await settle()).toBe(false)
  now.stored = [mine('last', 7, BEA)]
  expect(await settle()).toBe(false)
  expect(subscribe, 'it isn’t asked again and again').toHaveBeenCalledTimes(1)
  read(ME)
  await settle()
  expect(subscribe, 'nor for one’s own reading').toHaveBeenCalledTimes(1)
  read(BEA)
  expect(await settle()).toBe(true)
  expect(unsubscribe).toHaveBeenCalledTimes(subscribe.mock.calls.length)
  expect(list(), 'nothing is drawn again for it').toBe(list())
})

const edited = {...mine('last', 7, BEA), content: {kind: 'message', msgtype: 'text', body: 'x', edited: true}} as TimelineItemView
const sentBy = (sender: string, over: object = {}) => ({type: 'widget_room_event', event: {
  room_id: ROOM, event_id: '$r', type: 'm.reaction', sender, origin_server_ts: 60, content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$last', key: '❤️'}}, ...over,
}}) as unknown as CoreEvent
/** Where the engine puts its sign when she sends something, whatever that's about. */
const guessedAt = (at: number) => ({read_by: [BEA], read_timestamps: {[BEA]: at}})
const hearted = {reactions: [{key: '❤️', senders: [BEA]}]}
it('looks again once the other one has reacted in a chat that isn’t open, because no receipt tells of that', async () => {
  const {now, settle, emit, subscribe, changed} = setUp(viewOf({}), [mine('last', 7)])
  emit(sentBy(BEA))
  expect(changed, 'where it hasn’t looked yet, it still will').not.toHaveBeenCalled()
  expect(await settle()).toBe(false)
  now.stored = [{...mine('last', 7), ...hearted, ...guessedAt(60)}]
  for (const nothing of [sentBy(ME), sentBy('@bridge:x'), sentBy(BEA, {type: 'm.room.redaction'}), sentBy(BEA, {origin_server_ts: 'x'}), sentBy(BEA, {room_id: '!other:x'}), sentBy(BEA, {room_id: undefined})]) emit(nothing)
  expect(await settle()).toBe(false)
  expect(subscribe).toHaveBeenCalledTimes(1)
  emit(sentBy(BEA))
  expect(await settle()).toBe(true)
  now.stored = [mine('last', 7)]
  emit(sentBy(BEA))
  expect(await settle(), 'also when it’s taken back').toBe(true)
  expect(subscribe, 'and then there’s nothing left to find out').toHaveBeenCalledTimes(2)
})

it('takes a reaction to an older message for no sign that what came after that was read', async () => {
  const {now, reached, settle, emit, read} = setUp(viewOf({}), [mine('old', 3), mine('last', 7)])
  expect(await settle()).toBe(false)
  emit(sentBy(BEA))
  now.stored = [{...mine('old', 3), ...hearted}, {...mine('last', 7), ...guessedAt(60)}]
  expect(await settle()).toBe(false)
  now.open = now.stored
  reached.learn(ROOM, null, now.open)
  expect(now.open.map(each => reached.of(ROOM, null, each))).toEqual([true, false])
  read(BEA, '$last', {at: 70})
  expect(now.open.map(each => reached.of(ROOM, null, each)), 'the receipt says it, though the engine’s sign stays as it was').toEqual([true, true])
})

it('finds out what she had sent before achat started, and says nothing until then', async () => {
  const stored = [mine('old', 3), {...mine('last', 7), ...guessedAt(60)}]
  const {event} = sentBy(BEA) as unknown as {event: object}
  for (const [events, isRead] of [[[event], false], [[{...event, sender: '@c:x'}, {...event, origin_server_ts: 61}, {type: 'odd'}, null], true]] as const) {
    localStorage.clear()
    const {now, reached, answer} = setUp(viewOf({}), stored, true)
    now.open = stored
    reached.learn(ROOM, null, now.open)
    expect(reached.of(ROOM, null, stored[1])).toBe(false)
    now.events = events
    answer()
    await new Promise(resolve => setTimeout(resolve))
    expect(reached.of(ROOM, null, stored[1])).toBe(isRead)
  }
})

it('knows after a restart what she had said, though the engine only tells of what she sent since', async () => {
  const stored = [mine('last', 7), {...mine('next', 9), ...guessedAt(60)}]
  const first = setUp(viewOf({event_id: '$next', own: false}), stored)
  first.read(BEA)
  first.read('@c:x', '$next', {at: 55})
  first.end()
  const {signs} = setUp(viewOf({}), stored).reached
  expect([...signs(ROOM, null).told]).toEqual([['@c:x', {eventId: '$next', at: 55}], [BEA, {eventId: '$last', at: 50}]])
  expect([...seenBy(stored, ME, null, signs(ROOM, null))].map(([event, all]) => [event, all.map(({id}) => id)])).toEqual([['$next', ['@c:x']], ['$last', [BEA]]])
  first.read(BEA, '$next', {at: 90})
  await forgetReceipts()
  expect(createKeptReceipts(ME).all().size).toBe(0)
  for (const odd of ['x', '{}', '[1,["@b:x"],["@b:x","$1","now"]]']) {
    localStorage.setItem(`achat.receipts ${ME} ${ROOM}`, odd)
    expect(createKeptReceipts(ME).all().get(ROOM)?.size).toBe(0)
  }
})

it('waits until the engine has stored what it told of, but not for ever', async () => {
  vi.useFakeTimers()
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const {now, list, emit, unsubscribe} = setUp(viewOf({}), [mine('last', 7)])
  list()
  await wait(1)
  emit(sentBy(BEA))
  list()
  await wait(500)
  expect(list().previewRead).toBe(false)
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 0, value: {...mine('last', 7), ...hearted, ...guessedAt(60)}}]} as unknown as CoreEvent)
  await wait(500)
  expect(list().previewRead).toBe(true)

  now.view = viewOf({event_id: '$next'})
  now.stored = [mine('next', 9)]
  list()
  await wait(1)
  emit(sentBy(BEA, {origin_server_ts: 80}))
  list()
  await wait(5000)
  expect(unsubscribe).toHaveBeenCalledTimes(4)
})

it('takes no message for another one that isn’t there', async () => {
  expect(await setUp(viewOf({event_id: '$next'}), [mine('last', 7, BEA)]).settle()).toBe(false)
  const {now, list} = setUp(viewOf({}), [edited])
  list()
  now.view = viewOf({event_id: '$next'}) // while it looks
  await new Promise(resolve => setTimeout(resolve))
  now.stored = []
  expect(list().previewRead).toBe(false)
})

it('takes no message for another one that’s newer', async () => {
  const {now, reached, list, settle} = setUp(viewOf({}), [mine('last', 7, BEA)])
  list()
  now.view = viewOf({event_id: '$next'}) // while it looks
  now.stored = [mine('last', 7, BEA), mine('next', 9)]
  expect(await settle()).toBe(false)
  expect(await settle()).toBe(false)
  now.view = viewOf({event_id: '$third'})
  now.open = [mine('last', 7, BEA)]
  reached.learn(ROOM, null, now.open)
  expect(list().previewRead, 'the open chat hasn’t got it yet').toBe(false)
})

it('looks again at what it heard of while something else was last', async () => {
  const {now, read, settle} = setUp(viewOf({}), [mine('last', 7)])
  expect(await settle()).toBe(false)
  now.view = viewOf({event_id: '$hers', own: false})
  read(BEA, '$hers')
  now.view = viewOf({}) // hers was deleted
  now.stored = [mine('last', 7, BEA)]
  expect(await settle()).toBe(true)
})

it('starts over when the chat is one with somebody else', async () => {
  const {now, settle} = setUp(viewOf({}), [mine('last', 7, BEA)])
  expect(await settle()).toBe(true)
  now.view = viewOf({}, {direct_targets: ['@c:x']})
  expect(await settle()).toBe(false)
})

it('says nothing where there’s nothing to say: a call, what somebody else wrote, a group, one that’s on its way, an invitation', () => {
  for (const [latest, over] of [[{own: false}, {}], [{}, {is_direct: false}], [{}, {direct_targets: [BEA, '@c:x']}], [{event_id: null}, {}], [{kind: 'text', body: ''}, {}], [null, {}], [{}, {state: 'invited'}]] as const) {
    const {list, subscribe} = setUp(viewOf(latest, over), [mine('last', 7, BEA)])
    expect(list().previewRead).toBe(null)
    expect(subscribe).not.toHaveBeenCalled()
  }
})

it('goes by what an open chat has loaded, and by the same rule there', () => {
  const {now, reached, list, subscribe} = setUp(viewOf({}))
  now.open = [mine('one', 3), mine('two', 5, BEA), mine('last', 7)]
  reached.learn(ROOM, null, now.open)
  expect(now.open.map(each => reached.of(ROOM, null, each))).toEqual([true, true, false])
  expect(list().previewRead).toBe(false)
  now.open = [mine('one', 3), mine('two', 5), mine('last', 7, BEA)]
  reached.learn(ROOM, null, now.open)
  expect(now.open.map(each => reached.of(ROOM, null, each))).toEqual([true, true, true])
  expect(list().previewRead).toBe(true)
  expect(subscribe).not.toHaveBeenCalled()
})

it('takes nobody but the other one for having read it, such as a bridge’s helper', async () => {
  const {settle} = setUp(viewOf({}), [mine('last', 7, '@bot:x')])
  expect(await settle()).toBe(false)
})

it('keeps what was read when the sign of it moves on to something that says nothing', () => {
  const {now, reached} = setUp(viewOf({}))
  const last = mine('last', 7, BEA)
  reached.learn(ROOM, null, [last])
  now.open = [{...last, read_by: []}, hers('name', 9, {row: 'event', content: {kind: 'profile_change'}})]
  reached.learn(ROOM, null, now.open)
  expect(reached.of(ROOM, null, last)).toBe(true)
  expect(reached.of(ROOM, null, mine('next', 10))).toBe(false)
})

it('knows what they said that they’ve read, though they did something since that says nothing', async () => {
  const {now, reached, settle, read, changed} = setUp(viewOf({}), [mine('last', 7), hers('name', 9, {row: 'event', content: {kind: 'profile_change'}})])
  expect(await settle()).toBe(false)
  read(BEA, '$last', {threadId: '$root'})
  expect(await settle(), 'elsewhere').toBe(false)
  read(BEA, '$name')
  expect(await settle(), 'they opened the chat after that').toBe(true)
  now.open = [mine('last', 7), mine('next', 10), hers('again', 12, {row: 'event', content: {kind: 'profile_change'}})]
  reached.learn(ROOM, null, now.open)
  changed.mockClear()
  read(BEA, '$next', {at: 60})
  expect(changed, 'the engine itself says nothing about it').toHaveBeenCalledWith(ROOM)
  expect(reached.of(ROOM, null, now.open[1])).toBe(true)
  expect(reached.signs(ROOM, null).told.get(BEA)).toEqual({eventId: '$next', at: 60})
  read(BEA, '$last', {at: 40})
  expect(reached.signs(ROOM, null).told.get(BEA), 'one for threads as well can be older').toEqual({eventId: '$next', at: 60})
  expect(reached.signs(ROOM, '$root').told.get(BEA), 'threads have their own').toEqual({eventId: '$last', at: 50})
})

it('doesn’t go by this device’s clock', () => {
  const {reached} = setUp(viewOf({}))
  const sending = {...mine('new', 99_999, BEA), send_state: {status: 'sent'}} as unknown as TimelineItemView
  reached.learn(ROOM, null, [mine('old', 3), sending])
  expect(reached.of(ROOM, null, mine('next', 50)), 'its time was ahead').toBe(false)
  reached.learn(ROOM, null, [mine('last', 7, BEA)])
  expect(reached.of(ROOM, null, {...sending, timestamp: 1}), 'or behind').toBe(false)
  expect(reached.of(ROOM, null, mine('sending', 1, BEA)), 'once the server has it').toBe(true)
  expect(reached.of(ROOM, null, {...mine('x', 1), event_id: null})).toBe(null)
  expect(reached.of(ROOM, null, hers('hers', 1))).toBe(null)
})

it('tells threads and the room apart, except for the message that a thread is about', () => {
  const {reached, changed} = setUp(viewOf({}))
  const [root, reply] = [mine('root', 3), item('reply', {is_own: true, sender: ME, timestamp: 4, thread_root: '$root'})]
  reached.learn(ROOM, '$root', [root, {...reply, read_by: [BEA]}])
  expect(changed).toHaveBeenCalledExactlyOnceWith(ROOM)
  reached.learn(ROOM, '$root', [root, {...reply, read_by: [BEA]}])
  expect(changed, 'nothing is new').toHaveBeenCalledTimes(1)
  expect(reached.of(ROOM, '$root', reply)).toBe(true)
  expect(reached.of(ROOM, null, root), 'whoever has read the replies has read what they’re about').toBe(true)
  expect(reached.of(ROOM, '$root', root)).toBe(true)
  expect(reached.of(ROOM, null, mine('before', 2)), 'nobody knows that').toBe(false)
  expect(reached.of(ROOM, '$other', reply)).toBe(false)
})

it('knows of an edited message that the message itself was read', async () => {
  const {settle, now, read} = setUp(viewOf({event_id: '$edit', timestamp: 9}), [edited])
  expect(await settle()).toBe(true)
  now.stored = [edited, hers('words', 12)]
  now.view = viewOf({event_id: '$other', timestamp: 13})
  read(BEA)
  expect(await settle(), 'something else is last by now').toBe(false)
})

it('remembers it for the next start, and no longer than this person is signed in', async () => {
  const first = setUp(viewOf({}), [mine('last', 7, BEA)])
  expect(await first.settle()).toBe(true)
  const next = setUp(viewOf({}))
  expect(next.list().previewRead).toBe(true)
  expect(next.subscribe).not.toHaveBeenCalled()
  next.end()
  await forgetReached()
  next.reached.learn(ROOM, null, [mine('later', 9, BEA)])
  expect(localStorage.length, 'nothing comes back after signing out').toBe(0)
  localStorage.setItem(`achat.reached ${ME} ${ROOM}`, '{"readUpTo":"x"}')
  localStorage.setItem(`achat.reached ${ME} !other:x`, 'x')
  expect(createKeptReached(ME).all().size).toBe(0)
})

it('hears of what was read while it was closed before it has a list of rooms', async () => {
  expect(await setUp(viewOf({}), [mine('last', 7)]).settle()).toBe(false)
  const {now, read, settle} = setUp(viewOf({}), [mine('last', 7, BEA)])
  now.isListed = false
  read(BEA)
  now.isListed = true
  expect(await settle()).toBe(true)
})

it('keeps only the newest chats', () => {
  const kept = createKeptReached(ME)
  for (let i = 0; i < 503; i++) kept.keep(`!${i}`, {personId: BEA, readUpTo: 0, last: {id: `$${i}`, at: i}})
  expect([...kept.all().keys()].slice(-1)).toEqual(['!3'])
  expect(localStorage.length).toBe(500)
})

it('tries again with the next connection', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {now, settle, emit, changed} = setUp(viewOf({}), [mine('last', 7, BEA)])
  now.isOffline = true
  expect(await settle()).toBe(false)
  now.isOffline = false
  expect(await settle(), 'not all the time').toBe(false)
  emit({type: 'sync_status', state: 'live'})
  await vi.waitFor(() => expect(changed).toHaveBeenCalled())
  expect(await settle()).toBe(true)
})

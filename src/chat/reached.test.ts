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
/** When she said that she has read what she has, unless a test says otherwise. */
const SAID = 50
const mine = (id: string, at: number, ...by: string[]) => item(id, {is_own: true, sender: ME, timestamp: at, read_by: by, read_timestamps: Object.fromEntries(by.map(id => [id, SAID]))})
const hers = (id: string, at: number, over: object = {}) => item(id, {timestamp: at, read_by: [BEA], read_timestamps: {[BEA]: at}, ...over})
const viewOf = (latest: object | null, over: object = {}) => ({
  room_id: ROOM, display_name: 'Bea', state: 'joined', is_direct: true, direct_targets: [BEA], tags: [], counts: {}, notification: {},
  latest_event: latest && {own: true, kind: 'text', body: 'x', timestamp: 1, event_id: '$last', ...latest}, ...over,
}) as unknown as RoomListItemView

afterEach(() => { vi.useRealTimers() })
beforeEach(() => localStorage.clear())
afterEach(() => void vi.useRealTimers())
const RECEIPTS = `achat.receipts ${ME} ${ROOM}`
/** `stored` is what the engine has of the room, and `open` what's loaded of it on the screen. She has said that she has read something (`SAID`). */
const setUp = (view: RoomListItemView, stored: TimelineItemView[] = [], hasSaid = true) => {
  const now = {view, stored, isListed: true, open: [] as TimelineItemView[], isOffline: false}
  localStorage.setItem(RECEIPTS, localStorage.getItem(RECEIPTS) ?? JSON.stringify(hasSaid ? [[BEA, '$notShown', SAID]] : []))
  const endings: (() => void)[] = []
  const subscribe = vi.fn(async () => {
    if (now.isOffline) throw new Error('offline')
    return {subscription: 1, items: now.stored, read_marker: null}
  })
  const unsubscribe = vi.fn(async () => null)
  const {engine, emit, tellOfReceipts} = fakeEngine({timeline: {subscribe, unsubscribe}})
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
  return {now, reached, changed, subscribe, unsubscribe, emit, list, settle, read: (personId: string, eventId = '$last', over: object = {}) => tellOfReceipts([{roomId: ROOM, personId, eventId, at: SAID, threadId: null, ...over}]), end: () => endings.forEach(act => act())}
}

it('says in the list whether the other one has read the last message, also of a chat that isn’t open', async () => {
  const {now, list, settle, read, subscribe, unsubscribe} = setUp(viewOf({}), [mine('last', 7)], false)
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
<<<<<<< HEAD
const sentBy = (sender: string, over: object = {}) => ({type: 'widget_room_event', event: {
  room_id: ROOM, event_id: '$r', type: 'm.reaction', sender, origin_server_ts: 60, content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$last', key: '❤️'}}, ...over,
}}) as unknown as CoreEvent
/** Where the engine puts its sign when she sends something, whatever that's about. */
const guessedAt = (at: number) => ({read_by: [BEA], read_timestamps: {[BEA]: at}})
const hearted = {reactions: [{key: '❤️', senders: [BEA]}]}
=======
const sentBy = (sender: string, over: object = {}) => ({type: 'widget_room_event', event: {room_id: ROOM, type: 'm.reaction', sender, origin_server_ts: 60, ...over}}) as unknown as CoreEvent
const signedAt = (at: number) => ({read_by: [BEA], read_timestamps: {[BEA]: at}})
>>>>>>> claude/marks-in-picker
it('looks again once the other one has reacted in a chat that isn’t open, because no receipt tells of that', async () => {
  const {now, settle, emit, subscribe, changed} = setUp(viewOf({}), [mine('last', 7)])
  emit(sentBy(BEA))
  expect(changed, 'where it hasn’t looked yet, it still will').not.toHaveBeenCalled()
  expect(await settle()).toBe(false)
<<<<<<< HEAD
  now.stored = [{...mine('last', 7), ...hearted, ...guessedAt(60)}]
  for (const nothing of [sentBy(ME), sentBy('@bridge:x'), sentBy(BEA, {type: 'm.room.redaction'}), sentBy(BEA, {origin_server_ts: 'x'}), sentBy(BEA, {room_id: '!other:x'}), sentBy(BEA, {room_id: undefined})]) emit(nothing)
=======
  now.stored = [{...mine('last', 7), ...signedAt(60)}]
  for (const nothing of [sentBy(ME), sentBy('@bridge:x'), sentBy(BEA, {state_key: ''}), sentBy(BEA, {origin_server_ts: 'x'}), sentBy(BEA, {room_id: '!other:x'}), sentBy(BEA, {room_id: undefined})]) emit(nothing)
>>>>>>> claude/marks-in-picker
  expect(await settle()).toBe(false)
  expect(subscribe).toHaveBeenCalledTimes(1)
  emit(sentBy(BEA))
  expect(await settle()).toBe(true)
  now.stored = [mine('last', 7)]
<<<<<<< HEAD
  emit(sentBy(BEA))
=======
  emit(sentBy(BEA, {type: 'm.room.redaction'}))
>>>>>>> claude/marks-in-picker
  expect(await settle(), 'also when it’s taken back').toBe(true)
  expect(subscribe, 'and then there’s nothing left to find out').toHaveBeenCalledTimes(2)
})

<<<<<<< HEAD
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

it('knows after a restart what she had said, though the engine only tells of what she sent since', async () => {
  const stored = [mine('last', 7), {...mine('next', 9), ...guessedAt(60)}]
  const first = setUp(viewOf({event_id: '$next', own: false}), stored, false)
  first.read(BEA)
  first.read('@c:x', '$next', {at: 55})
  first.end()
  const told = setUp(viewOf({}), stored).reached.receipts(ROOM, null)!
  expect([...told]).toEqual([['@c:x', [{eventId: '$next', at: 55, isPlaced: false}]], [BEA, [{eventId: '$last', at: SAID, isPlaced: false}]]])
  expect([...seenBy(stored, ME, null, told)].map(([event, all]) => [event, all.map(({id}) => id)])).toEqual([['$next', ['@c:x']], ['$last', [BEA]]])
  first.read(BEA, '$next', {at: 90})
  await forgetReceipts()
  expect(createKeptReceipts(ME).all().size).toBe(0)
  for (const odd of ['x', '{}', '[1,["@b:x"],["@b:x","$1","now"]]']) {
    localStorage.setItem(`achat.receipts ${ME} ${ROOM}`, odd)
    expect(createKeptReceipts(ME).all().get(ROOM)?.size).toBe(0)
  }
})

const faces = ({now, reached}: Pick<ReturnType<typeof setUp>, 'now' | 'reached'>) => Object.fromEntries([...seenBy(now.open, ME, null, reached.receipts(ROOM, null))].map(([event, all]) => [event, all.map(({id, at}) => [id, at])]))
it('knows where a receipt is that’s for something the list doesn’t show, also once she sends something else, and after a restart', () => {
  const before = setUp(viewOf({}), [], false)
  before.now.open = [mine('old', 3), mine('last', 7, BEA), mine('next', 9)]
  before.read(BEA, '$reaction')
  before.now.open = [{...mine('old', 3), ...hearted}, mine('last', 7), {...mine('next', 9), ...guessedAt(60)}]
  const after = setUp(viewOf({}), [], false)
  after.now.open = before.now.open
  for (const each of [before, after]) {
    expect(faces(each)).toEqual({$last: [[BEA, SAID]]})
    each.read(BEA, '$reaction')
    expect(faces(each), 'the server can say it again').toEqual({$last: [[BEA, SAID]]})
  }
})

it('goes by an older receipt as long as nothing says where the newer ones are', () => {
  const chat = setUp(viewOf({}), [], false)
  chat.now.open = [mine('old', 3), mine('last', 7)]
  chat.read(BEA, '$old')
  // The engine leaves the time that it shows as it was when both are at the same message.
  for (let i = 1; i < 9; i++) chat.read(BEA, `$hidden${i}`, {at: SAID + i})
  expect(faces(chat)).toEqual({$old: [[BEA, SAID]]})
  chat.now.open = [mine('old', 3), {...mine('last', 7), ...guessedAt(58)}]
  chat.read(BEA, '$old')
  chat.reached.learn(ROOM, null, chat.now.open)
  expect(faces(chat)).toEqual({$last: [[BEA, 58]]})
  chat.read(BEA, '$old', {at: 70})
  chat.reached.learn(ROOM, null, chat.now.open)
  expect(faces(chat), 'another app can be behind').toEqual({$last: [[BEA, 58]]})
  expect(chat.reached.receipts(ROOM, null)!.get(BEA)!.map(({eventId}) => eventId), 'and only those that matter are kept').toEqual(['$last', '$hidden6', '$hidden7'])
  chat.changed.mockClear()
  chat.read(BEA, '$last', {at: 58})
  expect(chat.changed, 'the server can say it again').not.toHaveBeenCalled()
})

it('keeps receipts in threads too', () => {
  const [root, reply] = [mine('root', 3), {...mine('reply', 4), thread_root: '$root'}]
  setUp(viewOf({})).read(BEA, '$reply', {threadId: '$root'})
  const {reached} = setUp(viewOf({}))
  reached.learn(ROOM, '$root', [root, reply])
  expect(reached.of(ROOM, '$root', reply)).toBe(true)
})

it('goes by nothing that the engine only guesses', () => {
  const {now, reached} = setUp(viewOf({}), [], false)
  now.open = [{...mine('old', 3), ...hearted}, {...mine('last', 7), ...guessedAt(60)}]
  reached.learn(ROOM, null, now.open)
  expect(now.open.map(each => reached.of(ROOM, null, each))).toEqual([true, false])
})

it('keeps the receipts of the newest rooms and readers only', () => {
  const kept = createKeptReceipts(ME)
  const by = (count: number, from: number) => new Map(Array.from({length: count}, (_, i) => [`@${i}:x`, [{eventId: '$1', at: from + i, isPlaced: i === 40}]]))
  for (let i = 0; i < 203; i++) kept.keep(`!${i}:x`, by(1, 1000 - i))
  const all = () => createKeptReceipts(ME).all()
  expect([all().size, ...['!0:x', '!199:x', '!200:x'].map(id => all().has(id))]).toEqual([200, true, true, false])
  kept.keep('!new:x', by(41, 2000))
  expect(['!0:x', '!199:x'].map(id => all().has(id))).toEqual([true, false])
  expect([...all().get('!new:x')!.values()].flat().map(({at, isPlaced}) => [at, isPlaced])).toEqual(Array.from({length: 30}, (_, i) => [2040 - i, i === 0]))
  for (let i = 0; i < 9; i++) localStorage.setItem(`achat.receipts ${ME} !kept${i}:x`, '[["@b:x","$1",1]]')
  expect(all().size, 'also those that another version left').toBe(200)
})

it('keeps no old receipt when the device has no room for the new one', () => {
  const {read, reached} = setUp(viewOf({}))
  expect(localStorage.getItem(RECEIPTS)).not.toBeNull()
  const real = localStorage
  vi.stubGlobal('localStorage', {setItem: () => { throw new Error('full') }, removeItem: (key: string) => real.removeItem(key)})
  read(BEA, '$last', {at: 60})
  vi.unstubAllGlobals()
  expect(localStorage.getItem(RECEIPTS)).toBeNull()
  expect(reached.receipts(ROOM, null)?.size).toBe(1)
})

it('waits until the engine has stored what it told of, but not for ever', async () => {
  vi.useFakeTimers()
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const {now, list, emit, unsubscribe} = setUp(viewOf({}), [mine('last', 7)])
=======
it('waits until the engine has stored what it told of, but not for ever', async () => {
  vi.useFakeTimers()
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const {now, list, emit, unsubscribe} = setUp(viewOf({}), [{...mine('last', 7), read_timestamps: {}}])
>>>>>>> claude/marks-in-picker
  list()
  await wait(1)
  emit(sentBy(BEA))
  list()
  await wait(500)
  expect(list().previewRead).toBe(false)
<<<<<<< HEAD
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 0, value: {...mine('last', 7), ...hearted, ...guessedAt(60)}}]} as unknown as CoreEvent)
=======
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 0, value: {...mine('last', 7), ...signedAt(60)}}]} as unknown as CoreEvent)
>>>>>>> claude/marks-in-picker
  await wait(500)
  expect(list().previewRead).toBe(true)

  now.view = viewOf({event_id: '$next'})
<<<<<<< HEAD
  now.stored = [mine('next', 9)]
=======
  now.stored = [{...mine('last', 7), ...signedAt(60)}, {...mine('next', 9), read_timestamps: {}}]
>>>>>>> claude/marks-in-picker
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
  const {now, read, settle} = setUp(viewOf({}), [mine('last', 7)], false)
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
  const {now, reached, list, subscribe, read} = setUp(viewOf({}))
  now.open = [mine('one', 3), mine('two', 5, BEA), mine('last', 7)]
  reached.learn(ROOM, null, now.open)
  expect(now.open.map(each => reached.of(ROOM, null, each))).toEqual([true, true, false])
  expect(list().previewRead).toBe(false)
  now.open = [mine('one', 3), mine('two', 5), mine('last', 7)]
  read(BEA, '$last', {at: 60})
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
  const {now, reached, settle, read, changed} = setUp(viewOf({}), [mine('last', 7), hers('name', 9, {row: 'event', content: {kind: 'profile_change'}})], false)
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
  expect(reached.receipts(ROOM, null)?.get(BEA)?.find(({eventId}) => eventId === '$next')).toMatchObject({at: 60})
  read(BEA, '$x', {threadId: '$root', at: 70})
  expect(reached.receipts(ROOM, null)?.get(BEA)?.some(({eventId}) => eventId === '$x'), 'threads have their own').toBe(false)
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
  const {reached, changed, read} = setUp(viewOf({}))
  read(BEA, '$x', {threadId: '$root'})
  changed.mockClear()
  const [root, reply] = [mine('root', 3), item('reply', {is_own: true, sender: ME, timestamp: 4, thread_root: '$root'})]
  reached.learn(ROOM, '$root', [root, {...reply, read_by: [BEA], read_timestamps: {[BEA]: SAID}}])
  expect(changed).toHaveBeenCalledExactlyOnceWith(ROOM)
  reached.learn(ROOM, '$root', [root, {...reply, read_by: [BEA], read_timestamps: {[BEA]: SAID}}])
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
  await Promise.all([forgetReached(), forgetReceipts()])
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

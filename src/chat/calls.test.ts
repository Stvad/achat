import {expect, it, vi} from 'vitest'
import {withCalls} from './calls'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'
import type {Loaded} from './happenings'

const ROOM = '!r:x'
const RING = 'org.matrix.msc4075.rtc.notification'
const call = (id: string, over: object = {}) => item(id, {row: 'event', content: {kind: 'call_invite'}, ...over})
const ids = (items: readonly Loaded[]) => items.map(({id}) => id)

it('puts calls where they belong by their time, and none from before what’s loaded', () => {
  const items = [item('day', {event_id: null, timestamp: 0}), item('1', {timestamp: 10}), item('2', {timestamp: 20})]
  const calls = [call('b', {timestamp: 25}), call('a', {timestamp: 15}), call('old', {timestamp: 5})]
  expect(ids(withCalls(items, calls, false))).toEqual(['day', '1', 'a', '2', 'b'])
  expect(ids(withCalls(items, calls, true))).toEqual(['old', 'day', '1', 'a', '2', 'b'])
  expect(withCalls(items, [], true), 'nothing is made anew without any').toBe(items)
  expect(ids(withCalls(items, calls, false, false)), 'nor after them, around an old message').toEqual(['day', '1', 'a', '2'])
})

it('lets nobody’s wrong clock move the calls of others', () => {
  const items = [item('1', {timestamp: 10}), item('2', {timestamp: 20}), item('3', {timestamp: 30}), item('4', {timestamp: 40}), item('early', {timestamp: 1})]
  expect(ids(withCalls(items, [call('a', {timestamp: 15}), call('b', {timestamp: 25}), call('old', {timestamp: 5})], false))).toEqual(['1', 'a', '2', 'b', '3', '4', 'early'])
})

/** `known` is what the engine has of the notices that it leaves out of the list, by type. */
const open = async (known: Record<string, unknown[]>, over: Record<string, (params: never) => unknown> = {}) => {
  const events = vi.fn(async ({event_type}: {event_type: string}) => known[event_type] ?? [])
  const eventItems = vi.fn(async ({event_ids: [id]}: {event_ids: string[]}) => [call(id, {event_id: id, sender: '@cem:x', sender_name: 'Cem'})])
  const fake = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items: [item('1', {sender_name: 'Bea'})]}), unsubscribe: async () => null, eventItems, ...over,
      // Reactions are looked for too (src/chat/newReactions.ts).
      events: async (where: {event_type: string}) => (where.event_type === 'm.reaction' ? [] : (over.events ?? events)(where as never))},
  })
  const chat = createEngineChat(fake.engine, {userId: '@me:x', deviceId: 'D'})
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(1))
  const called = () => chat.happenings(ROOM).map(({kind, by}) => [kind, by.name])
  const diff = (...diffs: object[]) => fake.emit({type: 'timeline_diff', subscription: 2, diffs})
  const hear = (event: unknown) => fake.emit({type: 'widget_room_event', event})
  return {...fake, chat, events, eventItems, called, diff, hear}
}
const notice = (id: string, sender = '@b:x') => ({type: RING, event_id: id, sender, origin_server_ts: 6, content: {notification_type: 'ring'}, room_id: ROOM})
const deleted = (id: string) => ({...notice(id), content: {}})

it('finds the calls of Element Call that the engine leaves out, under both of their names', async () => {
  const {called, chat, eventItems} = await open({[RING]: [notice('$a'), deleted('$c')], 'm.rtc.notification': [notice('$b')]})
  await vi.waitFor(() => expect(called()).toEqual([['called', 'Bea'], ['called', 'Bea']]))
  expect(chat.messages(ROOM)).toHaveLength(1)
  expect(eventItems, 'which can ask the server, and that may never answer').not.toHaveBeenCalled()
  chat.dispose()
})

it('looks up the name of somebody of whom nothing else is loaded, once, and doesn’t wait for it', async () => {
  let answer = () => {}
  const eventItems = vi.fn(({event_ids: [id]}: {event_ids: string[]}) => new Promise(resolve => { answer = () => resolve([call(id, {sender_name: 'Cem'})]) }))
  const {called, chat, diff, events, hear} = await open({[RING]: [notice('$a', '@cem:x'), notice('$b', '@cem:x')]}, {eventItems})
  await vi.waitFor(() => expect(called()).toEqual([['called', '@cem:x'], ['called', '@cem:x']]))
  diff({op: 'push_front', value: item('0')})
  await vi.waitFor(() => expect(events).toHaveBeenCalledTimes(4))
  answer()
  await vi.waitFor(() => expect(called()).toEqual([['called', 'Cem'], ['called', 'Cem']]))
  expect(eventItems).toHaveBeenCalledOnce()
  hear(notice('$c', '@dan:x'))
  await vi.waitFor(() => expect(eventItems, 'also of one that’s heard').toHaveBeenCalledTimes(2))
  chat.dispose()
})

it('shows a new one as soon as it hears of it, only in open rooms, and drops one that’s deleted', async () => {
  const {called, hear, events, chat} = await open({})
  await vi.waitFor(() => expect(events).toHaveBeenCalledTimes(2))
  for (const event of [{...notice('$z'), room_id: '!other:x'}, {type: 'm.room.message', room_id: ROOM}, null, notice('$a'), notice('$b')]) hear(event)
  await vi.waitFor(() => expect(called()).toHaveLength(2))
  hear({type: 'm.room.redaction', room_id: ROOM, redacts: '$a', content: {}})
  await vi.waitFor(() => expect(called()).toHaveLength(1))
  hear({type: 'm.room.redaction', room_id: ROOM, content: {redacts: '$b'}})
  await vi.waitFor(() => expect(called()).toEqual([]))
  expect(events, 'nothing had to be looked up').toHaveBeenCalledTimes(2)
  chat.dispose()
})

it('looks again when older messages come or one gets readable, and not for each new one', async () => {
  const known: Record<string, unknown[]> = {}
  const {called, emit, events, chat, diff} = await open(known)
  await vi.waitFor(() => expect(events).toHaveBeenCalledTimes(2))
  // What the engine sends for a new message.
  diff({op: 'set', index: 0, value: item('1', {read_by: ['@b:x']})}, {op: 'push_back', value: item('2')}, {op: 'insert', index: 1, value: item('read', {event_id: null, row: 'read_marker', content: {kind: 'read_marker'}})})
  diff({op: 'remove', index: 1})
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(2))
  expect(events).toHaveBeenCalledTimes(2)
  const grows = async (what: string, change: () => void) => {
    const all = [...known[RING] ?? [], notice(`$${what}`)]
    known[RING] = all
    change()
    await vi.waitFor(() => expect(called(), what).toHaveLength(all.length))
  }
  await grows('older', () => diff({op: 'push_front', value: item('0')}))
  await grows('decrypted', () => diff({op: 'remove', index: 2}))
  await grows('a page without anything for the list', () => {
    emit({type: 'timeline_pagination', subscription: 2, reached_start: false, loading: true})
    emit({type: 'timeline_pagination', subscription: 2, reached_start: false, loading: false})
  })
  expect(events, 'once for each').toHaveBeenCalledTimes(8)
  chat.dispose()
})

it('drops the last one when a look finds it deleted, which wasn’t heard', async () => {
  const {called, events, chat, diff} = await open({[RING]: [notice('$a')]})
  await vi.waitFor(() => expect(called()).toHaveLength(1))
  let answer = () => {}
  events.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve([deleted('$a')]) }))
  diff({op: 'push_front', value: item('0')})
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(2))
  expect(called(), 'until then').toHaveLength(1)
  answer()
  await vi.waitFor(() => expect(called()).toEqual([]))
  chat.dispose()
})

it('looks once more if there’s more by the time it’s done', async () => {
  const known: Record<string, unknown[]> = {}
  const {called, events, chat, diff} = await open(known)
  await vi.waitFor(() => expect(events).toHaveBeenCalledTimes(2))
  let answer = () => {}
  events.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve([]) }))
  diff({op: 'push_front', value: item('0')})
  await vi.waitFor(() => expect(events).toHaveBeenCalledTimes(4))
  known[RING] = [notice('$a')]
  diff({op: 'push_front', value: item('00')})
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(3))
  answer()
  await vi.waitFor(() => expect(called()).toHaveLength(1))
  expect(events).toHaveBeenCalledTimes(6)
  chat.dispose()
})

it('looks in no room that was closed before it had loaded', async () => {
  const loads = new Map<string, () => void>()
  const subscribe = ({room_id: id}: {room_id: string}) => new Promise(resolve => { loads.set(id, () => resolve({subscription: loads.size, items: []})) })
  const events = vi.fn<(where: {room_id: string}) => Promise<never[]>>(async () => [])
  const {engine} = fakeEngine({account: {setReadReceipts: async () => null}, timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe, unsubscribe: async () => null, events}})
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  const ids = Array.from({length: 30}, (_, i) => `!${i}:x`)
  for (const id of ids) chat.messages(id)
  await vi.waitFor(() => expect(loads.size).toBe(ids.length))
  loads.forEach(answer => answer())
  await vi.waitFor(() => expect(events).toHaveBeenCalled())
  expect(events.mock.calls.map(([{room_id: id}]) => id)).not.toContain(ids[0])
  chat.dispose()
})

it('goes on without them if the engine can’t say, and tries again with the next change', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let isBroken = true
  const events = vi.fn(async () => {
    if (isBroken) throw new Error('no')
    return [notice('$a')]
  })
  const {called, chat, diff} = await open({}, {events})
  await vi.waitFor(() => expect(warn).toHaveBeenCalled())
  expect(called()).toEqual([])
  isBroken = false
  diff({op: 'push_back', value: item('2')})
  await vi.waitFor(() => expect(called()).toHaveLength(1))
  chat.dispose()
  warn.mockRestore()
})

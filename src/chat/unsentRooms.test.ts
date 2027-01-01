import {expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {remembered, type ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {toRoom} from './rooms'
import {createUnsentRooms} from './unsentRooms'

const event = (id: string, at: number, content: object = {msgtype: 'm.text', body: id}, type = 'm.room.message') => ({event_id: `$${id}`, type, sender: '@b:x', origin_server_ts: at, content})
const world = (...stored: ReturnType<typeof event>[]) => {
  const events = vi.fn(async ({event_type: type, limit}: {event_type: string; limit: number}) => stored.filter(one => one.type === type).toReversed().slice(0, limit))
  const {engine} = fakeEngine({timeline: {events}})
  const changed = vi.fn()
  const unsentRooms = createUnsentRooms({engine, userId: '@me:x'} as unknown as ChatCore, changed)
  const summary = remembered(toRoom)
  /** The engine lists the room anew, and the interface asks again when it hears of a change. */
  let view: RoomListItemView
  const listAgain = async () => {
    const show = () => unsentRooms.addTo(view, summary(view))
    show()
    await new Promise(resolve => setTimeout(resolve))
    expect(show()).toBe(show())
    return show()
  }
  const list = (latest: object = {}) => {
    view = {
      room_id: '!r:x', display_name: 'Room', state: 'joined', direct_targets: [], tags: [], counts: {}, notification: {},
      latest_event: {own: true, sender_label: null, kind: 'text', body: 'mine', timestamp: 50, sending: false, failed: true, event_id: null, ...latest},
    } as unknown as RoomListItemView
    return listAgain()
  }
  return {stored, events, changed, list, /** Something changed in another room. */ listAgain}
}

it('goes by what came after a message that wasn’t sent, and goes on showing that one', async () => {
  const {stored, list} = world(event('before', 10))
  expect(await list()).toMatchObject({lastActivity: 50, preview: 'You: mine', unsent: 'failed'})
  stored.push(event('hello?', 80))
  expect(await list()).toMatchObject({lastActivity: 80, preview: 'You: mine', unsent: 'failed', lastEventId: '$hello?'})
})

it('stays at the time of one’s own while nothing came after it', async () => {
  const {list} = world(event('before', 10))
  expect(await list({failed: false, sending: true})).toMatchObject({lastActivity: 50, unsent: 'waits', lastEventId: '$before'})
})

it('asks nothing about other rooms, nor twice about the same', async () => {
  const {events, changed, list} = world(event('a', 80))
  expect(await list({failed: false, event_id: '$mine'})).toMatchObject({lastActivity: 50, lastEventId: '$mine'})
  expect(events).not.toHaveBeenCalled()
  await list()
  expect(changed).toHaveBeenCalledTimes(1)
  events.mockClear()
  await list()
  const asked = events.mock.calls.map(([{event_type: type}]) => type)
  expect(asked).toEqual([...new Set(asked)])
  expect(changed, 'it’s the same as before').toHaveBeenCalledTimes(1)
})

it.each([
  ['can’t be read yet', event('x', 80, {algorithm: 'm.megolm.v1.aes-sha2'}, 'm.room.encrypted'), 80],
  ['is a sticker', event('x', 80, {body: 'wave'}, 'm.sticker'), 80],
  ['is a poll', event('x', 80, {'m.text': 'when?'}, 'org.matrix.msc3381.poll.start'), 80],
  ['is a call', event('x', 80, {call_id: '1'}, 'm.call.invite'), 80],
  ['is a call to a group', event('x', 80, {lifetime: 1}, 'org.matrix.msc4075.rtc.notification'), 80],
  ['is one by its newer name', event('x', 80, {lifetime: 1}, 'm.rtc.notification'), 80],
  ['asks to compare emoji', event('x', 80, {msgtype: 'm.key.verification.request', body: ''}), 50],
  ['changes an older message', event('x', 80, {msgtype: 'm.text', body: '* before', 'm.relates_to': {rel_type: 'm.replace', event_id: '$before'}}), 50],
  ['was deleted', event('x', 80, {}), 50],
  ['is a step in passing', event('x', 80, {msgtype: 'm.notice', body: 'reading', 'm.relates_to': {rel_type: 'm.thread', event_id: '$t'}}), 50],
])('goes by what %s only if that’s something new', async (_, one, at) => {
  const {list} = world(event('before', 10), one)
  expect((await list()).lastActivity).toBe(at)
})

it('keeps what it knew while it asks again, and when that fails', async () => {
  const {events, list} = world(event('hello?', 80))
  await list()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  events.mockRejectedValue(new Error('the engine is busy'))
  expect((await list()).lastActivity).toBe(80)
  warn.mockRestore()
})

it('takes no answer that a newer question has overtaken', async () => {
  const {stored, events, list} = world(event('old', 60))
  const late = Promise.withResolvers<ReturnType<typeof event>[]>()
  events.mockImplementationOnce(() => late.promise)
  await list()
  stored.push(event('new', 80))
  expect((await list()).lastActivity).toBe(80)
  late.resolve([event('old', 60)])
  expect((await list()).lastActivity).toBe(80)
})

it('finds what was said among what wasn’t', async () => {
  const edit = {msgtype: 'm.text', body: '* before', 'm.relates_to': {rel_type: 'm.replace', event_id: '$before'}}
  const {list} = world(event('hello?', 80), event('edit1', 90, edit), event('edit2', 91, edit))
  expect((await list()).lastActivity).toBe(80)
})

it('isn’t held at the top by somebody’s wrong clock', async () => {
  const {stored, list} = world(event('from the future', 9e12))
  expect((await list()).lastActivity).toBeGreaterThan(80)
  stored.push(event('hello?', 80))
  expect((await list()).lastActivity).toBe(80)
  stored.push(event('beyond all time', 9e15))
  expect(Number.isNaN(new Date((await list()).lastActivity).getTime())).toBe(false)
})

it('forgets what came after one that has been sent meanwhile', async () => {
  const {events, list} = world(event('hello?', 80))
  await list()
  await list({failed: false, event_id: '$mine', timestamp: 90})
  events.mockImplementation(() => new Promise(() => {})) // what it says before it has looked
  expect((await list({timestamp: 95})).lastEventId).toBeNull()
})

it('keeps what it knew when there’s nothing but edits since, however many', async () => {
  const edit = {msgtype: 'm.text', body: '* hello?', 'm.relates_to': {rel_type: 'm.replace', event_id: '$hello?'}}
  const {stored, list} = world(event('hello?', 80))
  await list()
  for (let i = 0; i < 100; i++) stored.push(event(`edit${i}`, 90 + i, edit))
  expect(await list()).toMatchObject({lastActivity: 80, lastEventId: '$hello?'})
})

it('asks again with the next change in the list after it failed, and not by itself', async () => {
  const {events, changed, list, listAgain} = world(event('hello?', 80))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  events.mockRejectedValue(new Error('the engine is busy'))
  expect((await list()).lastActivity).toBe(50)
  expect(changed).not.toHaveBeenCalled()
  await new Promise(resolve => setTimeout(resolve)) // the last try has failed, too
  events.mockReset().mockImplementation(async ({event_type: type}) => (type === 'm.room.message' ? [event('hello?', 80)] : []))
  expect((await listAgain()).lastActivity).toBe(80)
  warn.mockRestore()
})

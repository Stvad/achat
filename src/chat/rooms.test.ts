import {expect, it} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {createMarks, toRoom} from './rooms'

const room = (over: object = {}) => toRoom({
  room_id: '!r:x', display_name: 'Room', display_avatar_url: null, state: 'joined', is_direct: false, direct_targets: [], tags: [], encrypted: true,
  counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, latest_event: null, unread: 0, ...over,
} as unknown as RoomListItemView)
const counts = (over: object) => ({unread: 0, notifying: 0, highlight: 0, marked: false, ...over})
it('says that a room isn’t encrypted only once that’s known', () => {
  expect([true, false, null].map(encrypted => room({encrypted}).encrypted)).toEqual([true, false, null])
})

it('knows whether the newest message there is still on its way, or won’t be sent', () => {
  const newest = {own: true, kind: 'text', body: 'hi', timestamp: 5, sending: false, failed: false}
  const unsent = (over: object) => room({latest_event: {...newest, ...over}}).unsent
  expect([unsent({sending: true}), unsent({failed: true}), unsent({}), room().unsent]).toEqual(['waits', 'failed', null, null])
})

const latest = (over: object) => room({latest_event: {sender: '@b:x', own: false, sender_label: null, kind: 'text', body: 'hi', timestamp: 5, ...over}}).preview

it('tells a mention from other unread messages, and those from what makes no noise', () => {
  expect(room({unread: 3, counts: counts({unread: 3, notifying: 2, highlight: 1})})).toMatchObject({unread: 2, mentions: 1, quietNews: true, markedUnread: false})
  expect(room({unread: 3, notification: {room: 'mute', default: 'all'}})).toMatchObject({unread: 0, mentions: 0, quietNews: true})
  expect(room({counts: counts({marked: true})})).toMatchObject({unread: 0, quietNews: false, markedUnread: true})
})

it('doesn’t take what the engine calls a room it knows nothing of yet for its name', () => {
  expect(room({encrypted: null, display_name: 'Empty Room'}).name).toBe('Loading…')
  expect(room({encrypted: null, display_name: '!r:x'}).name).toBe('Loading…')
  expect(room({encrypted: null, display_name: 'Dinner'}).name).toBe('Dinner')
  expect(room({display_name: 'Empty Room'}).name, 'everybody left').toBe('Empty Room')
  expect(room({encrypted: null, display_name: 'Empty Room', state: 'invited'}).name, 'an invitation never says more').toBe('Empty Room')
})

it('follows the account’s default until the room has its own notification setting', () => {
  expect(room().notify).toBe('all')
  expect(room({notification: {room: null, default: 'mentions'}}).notify).toBe('mentions')
  expect(room({notification: {room: 'mute', default: 'all'}}).notify).toBe('none')
})

it('previews who wrote it in a group, and what it is when there are no words', () => {
  expect(latest({})).toBe('hi')
  expect(latest({sender_label: 'Bea'})).toBe('Bea: hi')
  expect(latest({own: true})).toBe('You: hi')
  expect(room({is_direct: true, direct_targets: ['@b:x'], latest_event: {own: true, kind: 'text', body: 'hi', timestamp: 5}}).preview, 'a check mark says so').toBe('hi')
  expect(latest({kind: 'image', body: ''})).toBe('Photo')
  expect(latest({kind: 'image', body: 'the lake'})).toBe('Photo: the lake')
  expect(latest({kind: 'location', body: 'Location was shared at geo:1,2'})).toBe('Location')
  expect(latest({kind: 'location', body: 'The lighthouse'})).toBe('Location: The lighthouse')
})

it('can show the time of a message that claims to be from after the end of time', () => {
  expect(new Date(room({latest_event: {kind: 'text', body: '', timestamp: Number.MAX_SAFE_INTEGER}}).lastActivity).getTime()).not.toBeNaN()
})

it('can turn notifications on where the account has them off', async () => {
  const modes: unknown[] = []
  const inAccountWith = (usual: string) => createMarks({
    rooms: () => [{room_id: '!r:x', notification: {room: 'mute', default: usual}}],
    engine: {rpc: {notifications: {setRoomNotificationMode: async ({mode}: {mode: unknown}) => modes.push(mode)}}},
  } as unknown as ChatCore)
  await inAccountWith('mentions').notify('!r:x', 'on')
  await inAccountWith('mute').notify('!r:x', 'on')
  expect(modes).toEqual([null, 'all'])
})

it('turns them on in a direct chat with a bridge’s helpers like in other direct chats', async () => {
  const modes: unknown[] = []
  const turnOn = (direct: string, is_direct = true, group = 'mentions') => createMarks({
    rooms: () => [{room_id: '!r:x', is_direct, notification: {room: 'mute', default: group}}],
    engine: {rpc: {notifications: {defaultModes: async () => ({direct, group}), setRoomNotificationMode: async ({mode}: {mode: unknown}) => modes.push(mode)}}},
  } as unknown as ChatCore).notify('!r:x', 'on')
  await turnOn('all')
  await turnOn('mentions')
  await turnOn('all', false)
  await turnOn('mentions', true, 'all')
  expect(modes).toEqual(['all', null, null, 'mentions'])
})

import {beforeEach, expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createPeople} from './people'

const room = (room_id: string, timestamp: number, over: object = {}) => ({room_id, state: 'joined', room_kind: 'text', join_rule: 'invite', latest_event: {timestamp}, ...over}) as RoomListItemView
let members: Record<string, string[]>
let ignored: string[]
let rooms: RoomListItemView[]
const list = vi.fn(async ({room_id: id}: {room_id: string}) => {
  if (!members[id]) throw new Error('gone')
  // A name is whatever somebody calls themselves. Here it's what's before the first number.
  return members[id].map(user_id => ({user_id, display_name: /^@([a-z]+)/.exec(user_id)![1], avatar_url: null}))
})
const people = () => createPeople({engine: fakeEngine({members: {list}, account: {ignoredUsers: async () => ignored}}).engine, userId: '@me:x', rooms: () => rooms} as unknown as ChatCore)
const met = async () => (await people().met()).map(({name, roomIds}) => [name, roomIds])
beforeEach(() => {
  vi.useRealTimers()
  list.mockClear()
  ignored = []
  members = {'!dinner': ['@me:x', '@kim:x', '@ann:x'], '!hike': ['@me:x', '@ann:x']}
  rooms = [room('!dinner', 1), room('!hike', 9)]
})

it('knows who is in the latest conversations, but not in very big ones', async () => {
  members['!crowd'] = ['@me:x', '@kim:x', ...Array.from({length: 49}, (_, i) => `@stranger${i}:x`)]
  members['!space'] = members['!invited'] = members['!public'] = ['@stranger:x']
  rooms.push(room('!crowd', 5), room('!broken', 4), room('!space', 8, {room_kind: 'space'}), room('!invited', 7, {state: 'invited'}), room('!public', 6, {join_rule: 'public'}))
  expect(await met()).toEqual([['ann', ['!hike', '!dinner']], ['kim', ['!dinner']]])
  expect(list, 'all members of a public room can be thousands').not.toHaveBeenCalledWith(expect.objectContaining({room_id: '!public'}))
})

it('tells apart two people who go by the same name, and leaves out whom you ignore', async () => {
  members['!hike'].push('@kim2:x', '@pest:x')
  ignored = ['@pest:x']
  expect((await met()).map(([name]) => name)).toEqual(['ann', 'kim (@kim:x)', 'kim (@kim2:x)'])
})

it('doesn’t wait for a room that never answers, nor asks for all at once, nor again at once', async () => {
  vi.useFakeTimers()
  rooms = Array.from({length: 40}, (_, i) => room(`!r${i}`, i))
  for (const {room_id: id} of rooms) members[id] = ['@ann:x']
  list.mockImplementationOnce(() => new Promise(() => {}))
  const mine = people()
  const answer = mine.met()
  expect(list).toHaveBeenCalledTimes(6)
  await vi.advanceTimersByTimeAsync(5000)
  expect((await answer)[0].roomIds).toHaveLength(29)
  await mine.met()
  expect(list).toHaveBeenCalledTimes(30)
})

it('knows somebody who left by the name they had, told apart from somebody who has it now', async () => {
  const views: Record<string, {membership: string; display_name: string | null}> = {
    '@left:x': {membership: 'leave', display_name: 'ann'}, '@kim:x': {membership: 'join', display_name: 'kim'}, '@sam:x': {membership: 'leave', display_name: 'sam'},
  }
  const member = async ({user_id}: {user_id: string}) => (views[user_id] ? {user_id, avatar_url: null, ...views[user_id]} : null)
  const {former} = createPeople({engine: fakeEngine({members: {list, member}}).engine, userId: '@me:x', rooms: () => rooms} as unknown as ChatCore)
  expect(await former('!dinner', '@sam:x')).toEqual({id: '@sam:x', name: 'sam', me: false, picture: null})
  expect((await former('!dinner', '@left:x'))?.name).toBe('ann (@left:x)')
  expect(await former('!dinner', '@kim:x'), 'is still there').toBeNull()
  expect(await former('!dinner', '@never:x')).toBeNull()
})

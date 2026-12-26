import {expect, it} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createPeople} from './people'

const room = (room_id: string, timestamp: number, over: object = {}) => ({room_id, state: 'joined', room_kind: null, latest_event: {timestamp}, ...over}) as RoomListItemView
const crowd = Array.from({length: 51}, (_, i) => `@stranger${i}:x`)
const MEMBERS: Record<string, string[]> = {
  '!dinner': ['@me:x', '@kim:x', '@ann:x'], '!hike': ['@me:x', '@ann:x'], '!public': ['@me:x', '@kim:x', ...crowd], '!space': ['@me:x', '@else:x'], '!invited': ['@inviter:x'],
}

it('knows who is in the latest conversations, but not in very big ones', async () => {
  const {engine} = fakeEngine({members: {list: async ({room_id}: {room_id: string}) => {
    if (room_id === '!broken') throw new Error('gone')
    return MEMBERS[room_id].map(user_id => ({user_id, display_name: user_id.slice(1, -2), avatar_url: null}))
  }}})
  const rooms = [room('!dinner', 1), room('!hike', 9), room('!public', 5), room('!broken', 4), room('!space', 8, {room_kind: 'space'}), room('!invited', 7, {state: 'invited'})]
  const people = createPeople({engine, userId: '@me:x', rooms: () => rooms} as unknown as ChatCore)
  expect((await people.met()).map(({name, roomIds}) => [name, roomIds])).toEqual([['ann', ['!hike', '!dinner']], ['kim', ['!dinner']]])
})

import {expect, it, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createSpaces, roomsUnder} from './spaces'

it('finds rooms in spaces within a space, even when they contain each other', () => {
  const tree: Record<string, string[]> = {family: ['chat', 'trips'], trips: ['lake', 'family'], other: ['work']}
  const rooms = new Map(Object.entries(tree).map(([id, children]) => [id, {space_children: children.map(room_id => ({room_id}))} as RoomListItemView]))
  expect([...roomsUnder('family', rooms)].sort()).toEqual(['chat', 'family', 'lake', 'trips'])
  expect([...roomsUnder('nowhere', rooms)]).toEqual([])
})

const room = (room_id: string, over: object = {}) => ({room_id, state: 'joined', room_kind: 'room', display_name: `our ${room_id}`, display_avatar_url: null, topic_preview: null, space_children: [], ...over}) as unknown as RoomListItemView
const found = (room_id: string, over: object = {}) => ({room_id, name: room_id, canonical_alias: null, avatar_url: null, room_kind: 'room', num_joined_members: 3, join_rule: 'invite', allowed_room_ids: [], children: [], ...over})
const child = (room_id: string) => ({room_id, via: ['x']})
const setUp = (rooms: RoomListItemView[], pages: object[][]) => {
  const hierarchy = vi.fn(async ({from}: {from: string | null}) => ({rooms: pages[Number(from ?? 0)], next_batch: Number(from ?? 0) + 1 < pages.length ? String(Number(from ?? 0) + 1) : null}))
  const {engine} = fakeEngine({spaces: {hierarchy}})
  return {spaces: createSpaces({engine, userId: '@me:x', rooms: () => rooms} as unknown as ChatCore), hierarchy}
}

it('tells apart the spaces you’re in from invitations to one', () => {
  const {spaces} = setUp([room('b', {room_kind: 'space'}), room('a', {room_kind: 'space'}), room('new', {room_kind: 'space', state: 'invited'}), room('gone', {room_kind: 'space', state: 'left'}), room('chat')], [])
  expect(spaces.list().map(({id}) => id)).toEqual(['a', 'b'])
  expect(spaces.invitations()).toEqual([{id: 'new', name: 'our new'}])
})

it('lists what a space holds, over several pages, and says how to get in', async () => {
  const {spaces} = setUp([room('space', {room_kind: 'space'}), room('ours'), room('asked', {state: 'invited'}), room('gone', {state: 'left'})], [
    [found('space', {children: ['ours', 'public', 'members', 'others', 'closed', 'within', 'secret', 'asked', 'gone', 'left'].map(child)}), found('ours')],
    [found('asked'), found('gone'), found('left', {join_rule: 'restricted', allowed_room_ids: ['gone']})],
    [found('public', {join_rule: 'public'}), found('members', {join_rule: 'restricted', allowed_room_ids: ['space']}), found('others', {join_rule: 'restricted', allowed_room_ids: ['elsewhere']}),
      found('closed'), found('within', {room_kind: 'space', children: [child('deep')]}), found('deep')],
  ])
  const rooms = await spaces.roomsIn('space')
  expect(rooms.map(({id, name, access, space}) => [id, name, access, space])).toEqual([
    ['ours', 'our ours', 'joined', false], ['public', 'public', 'open', false], ['members', 'members', 'open', false], ['others', 'others', 'maybe', false],
    ['closed', 'closed', 'maybe', false], ['within', 'within', 'maybe', true], ['secret', 'secret', 'maybe', false],
    ['asked', 'asked', 'open', false], ['gone', 'gone', 'maybe', false], ['left', 'left', 'maybe', false],
  ])
})

it('names a room as people here know it, else by its address', async () => {
  const {spaces} = setUp([room('ours', {display_avatar_url: 'mxc://here'})], [[
    found('space', {children: ['ours', 'named', 'nameless'].map(child)}), found('ours', {avatar_url: 'mxc://there'}), found('named', {avatar_url: 'mxc://there'}), found('nameless', {name: null, canonical_alias: '#talk:x'}),
  ]])
  expect((await spaces.roomsIn('space')).map(({name, picture}) => [name, picture])).toEqual([['our ours', 'mxc://here'], ['named', 'mxc://there'], ['#talk:x', null]])
})

it('believes the server about what was taken out, and the device where the server says nothing', async () => {
  const space = room('space', {room_kind: 'space', space_children: [child('ours')]})
  expect(await setUp([space, room('ours')], [[found('space')]]).spaces.roomsIn('space')).toEqual([])
  expect((await setUp([space, room('ours')], [[]]).spaces.roomsIn('space')).map(({id}) => id)).toEqual(['ours'])
})

it('stops with a server that never comes to an end', async () => {
  const {spaces, hierarchy} = setUp([], Array.from({length: 1000}, () => []))
  await spaces.roomsIn('space')
  expect(hierarchy.mock.calls.length).toBeLessThan(20)
})

it('makes a space that nobody can find or join without an invitation', async () => {
  const create = vi.fn(async () => '!new')
  const {engine} = fakeEngine({rooms: {create}})
  const spaces = createSpaces({engine, userId: '@me:x', rooms: () => []} as unknown as ChatCore)
  expect(await spaces.create({name: 'Family', people: ['@bea:x']})).toBe('!new')
  expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({name: 'Family', kind: 'space', invite: ['@bea:x'], public: false}))
})

it('lets whoever may set a space’s name change what it’s called', async () => {
  const change = async (own_power_level: number, levels: object) => {
    const {engine} = fakeEngine({members: {permissions: async () => ({own_power_level, can_invite: true, can_manage_children: false}), powerLevels: async () => levels}})
    return createSpaces({engine, userId: '@me:x', rooms: () => []} as unknown as ChatCore).allowed('space')
  }
  expect(await change(50, {state_default: 50, events: {}})).toEqual({rooms: false, invite: true, change: true})
  expect(await change(50, {state_default: 50, events: {'m.room.name': 100}})).toEqual({rooms: false, invite: true, change: false})
})

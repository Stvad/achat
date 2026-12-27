import fc from 'fast-check'
import {expect} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createSpaces} from './spaces'

const SPACE = '!space:x'
const id = fc.constantFrom('!a:x', '!b:x', '!c:x', '!d:x', '!e:x')
const told = fc.record({
  room_id: id, name: fc.option(fc.string()), canonical_alias: fc.option(fc.constant('#a:x')), avatar_url: fc.constant(null), room_kind: fc.constantFrom('room', 'space'),
  num_joined_members: fc.nat(9), join_rule: fc.constantFrom('invite', 'public', 'knock', 'restricted', 'knock_restricted', 'odd'), allowed_room_ids: fc.uniqueArray(id), children: fc.constant([]),
})
const here = fc.record({room_id: id, state: fc.constantFrom('joined', 'invited', 'left'), room_kind: fc.constant('room'), display_name: fc.string(), display_avatar_url: fc.constant(null)})

/** Which page something is on is up to the server, and it may leave out any room. */
fuzz('lists each room of a space once, says rightly how to get in, however the server cuts it into pages', 300, fc.asyncProperty(
  fc.uniqueArray(id), fc.uniqueArray(told, {selector: room => room.room_id}), fc.uniqueArray(here, {selector: room => room.room_id}), fc.array(fc.nat(6), {maxLength: 4}), async (children, rooms, own, cuts) => {
    const all = [{room_id: SPACE, name: 'Space', canonical_alias: null, avatar_url: null, room_kind: 'space', num_joined_members: 1, join_rule: 'invite', allowed_room_ids: [], children: children.map(room_id => ({room_id, via: ['x']}))}, ...rooms]
    const edges = [0, ...[...cuts].sort((a, b) => a - b), all.length]
    const hierarchy = async ({from}: {from: string | null}) => {
      const page = Number(from ?? 0)
      return {rooms: all.slice(edges[page], edges[page + 1]), next_batch: page + 2 < edges.length ? String(page + 1) : null}
    }
    const {engine} = fakeEngine({spaces: {hierarchy}})
    const listed = await createSpaces({engine, userId: '@me:x', rooms: () => own as unknown as RoomListItemView[]} as unknown as ChatCore).roomsIn(SPACE)
    expect(listed.map(room => room.id)).toEqual(children)
    const stateOf = (room: string) => own.find(({room_id}) => room_id === room)?.state
    for (const {id: room, access, name} of listed) {
      expect(access === 'joined').toBe(stateOf(room) === 'joined')
      const there = rooms.find(({room_id}) => room_id === room)
      const isLetIn = stateOf(room) === 'invited' || there?.join_rule === 'public' || (/restricted/.test(there?.join_rule ?? '') && there!.allowed_room_ids.some(other => stateOf(other) === 'joined'))
      if (access !== 'joined') expect(access).toBe(isLetIn ? 'open' : 'maybe')
      expect(typeof name).toBe('string')
    }
  }))

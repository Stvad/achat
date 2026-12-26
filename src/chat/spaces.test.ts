import {expect, it} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {roomsUnder} from './spaces'

it('finds rooms in spaces within a space, even when they contain each other', () => {
  const tree: Record<string, string[]> = {family: ['chat', 'trips'], trips: ['lake', 'family'], other: ['work']}
  const rooms = new Map(Object.entries(tree).map(([id, children]) => [id, {space_children: children.map(room_id => ({room_id}))} as RoomListItemView]))
  expect([...roomsUnder('family', rooms)].sort()).toEqual(['chat', 'family', 'lake', 'trips'])
  expect([...roomsUnder('nowhere', rooms)]).toEqual([])
})

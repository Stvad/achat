import fc from 'fast-check'
import {expect} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {arrangeRooms} from './arrangeRooms'

const name = fc.oneof(fc.string({unit: 'grapheme', maxLength: 6}), fc.constantFrom('Lake', 'lake house', 'İstanbul', 'The lake', ''))
const rooms = fc.uniqueArray(fc.record({
  id: fc.string({minLength: 1, maxLength: 4}), name, invited: fc.boolean(), favourite: fc.boolean(), lowPriority: fc.boolean(), lastActivity: fc.nat(5),
}), {selector: ({id}) => id, maxLength: 12}) as unknown as fc.Arbitrary<RoomSummary[]>

const ids = (list: readonly RoomSummary[]) => list.map(({id}) => id).sort()

fuzz('shows every room once, with nothing set apart from what comes later', 200, fc.property(rooms, fc.func(fc.boolean()), (all, answer) => {
  const isLast = ({id}: RoomSummary) => answer(id)
  const before = [...all]
  const {main, low} = arrangeRooms(all, '  ', isLast)
  expect(all).toEqual(before)
  expect(ids([...main, ...low])).toEqual(ids(all))
  expect(low.every(room => room.lowPriority) && main.every(room => !room.lowPriority)).toBe(true)
  for (const list of [main, low]) {
    list.slice(1).forEach((room, i) => {
      const [place, above] = [room, list[i]].map(({invited, favourite}) => (invited ? 0 : favourite ? 1 : 2))
      const [last, lastAbove] = [isLast(room), isLast(list[i])]
      expect(last === lastAbove ? above < place || (above === place && list[i].lastActivity >= room.lastActivity) : last).toBe(true)
    })
  }
}))

fuzz('finds a room by any part of its name, and only those', 200, fc.property(rooms, name, fc.nat(6), fc.nat(6), (all, other, from, length) => {
  for (const query of [other, ...all.map(room => room.name.slice(from, from + length))]) {
    const wanted = query.trim().toLowerCase()
    if (!wanted) continue
    const {main, low} = arrangeRooms(all, query)
    expect(low).toEqual([])
    expect(ids(main)).toEqual(ids(all.filter(room => room.name.toLowerCase().includes(wanted))))
  }
}))

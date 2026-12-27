import fc from 'fast-check'
import {expect} from 'vitest'
import type {OwnExtension} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {isSame, merge} from './merge'

const count = fc.nat(2)
const state: fc.Arbitrary<OwnExtension> = fc.record({
  id: fc.constant('one'), carried: fc.constantFrom(null, {roomId: '!a', id: 'x', eventId: '$1'}, {roomId: '!a', id: 'x', eventId: '$2'}), name: fc.constantFrom('a', 'b'), hash: fc.constantFrom('x', 'y'), rooms: fc.constantFrom(null, ['!a']), removed: fc.boolean(), changes: count, on: fc.boolean(), switches: count,
})

fuzz('gives all devices the same, whatever they hear first and how often', 300, fc.property(state, state, state, (a, b, c) => {
  expect(merge(a, b)).toEqual(merge(b, a))
  expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)))
  expect(isSame(merge(merge(a, b), b), merge(a, b))).toBe(true)
}))

fuzz('forgets no switching off that the other one didn’t know', 200, fc.property(state, state, (a, b) => {
  const off = {...a, on: false, switches: b.switches + 1}
  expect(merge(off, b).on).toBe(false)
  expect(merge({...a, on: false, switches: b.switches}, b).on).toBe(false)
}))

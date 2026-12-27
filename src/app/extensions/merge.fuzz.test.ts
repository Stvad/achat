import fc from 'fast-check'
import {expect, it} from 'vitest'
import type {OwnExtension} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {isOn, isSame, merge, switchedOff, switchedOn} from './merge'

const count = fc.nat(2)
const state: fc.Arbitrary<OwnExtension> = fc.record({
  id: fc.constant('one'), carried: fc.constantFrom(null, {roomId: '!a', id: 'x', eventId: '$1'}, {roomId: '!a', id: 'x', eventId: '$2'}), name: fc.constantFrom('a', 'b'), from: fc.constantFrom(null, {id: '@a:x', name: 'A', isChanged: false, isSure: true}, {id: '@a:x', name: 'A', isChanged: true, isSure: false}), hash: fc.constantFrom('x', 'y'), at: fc.constantFrom('x', 'y'), rooms: fc.constantFrom(null, ['!a']), removed: fc.boolean(), changes: count, offs: fc.dictionary(fc.constantFrom('phone', 'tablet'), fc.tuple(count, count).map(([a, b]) => [Math.max(a, b), Math.min(a, b)] as const)),
})

fuzz('gives all devices the same, whatever they hear first and how often', 300, fc.property(state, state, state, (a, b, c) => {
  expect(merge(a, b)).toEqual(merge(b, a))
  expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)))
  expect(isSame(merge(merge(a, b), b), merge(a, b))).toBe(true)
}))

it('keeps whose it was if another achat, which doesn’t know of that, says the same without it', () => {
  const mine: OwnExtension = {id: 'one', carried: null, name: 'a', from: {id: '@a:x', name: 'A', isChanged: false, isSure: true}, hash: 'x', at: 'x', rooms: null, removed: false, changes: 1, offs: {}}
  const {from: _, ...older} = mine
  const theirs = {...older, offs: switchedOff(older, 'tablet')} as OwnExtension
  for (const both of [merge(mine, theirs), merge(theirs, mine)]) expect(both).toEqual({...theirs, from: mine.from})
  expect(isSame(mine, older as OwnExtension), 'and the account hears of it').toBe(false)
  expect(isSame({...mine, from: null}, older as OwnExtension), 'but not of nothing').toBe(true)
})

fuzz('an off holds until someone who knew of it switches it on, however often it went on and off elsewhere', 200, fc.property(state, state, fc.nat(4), (a, b, times) => {
  const off = {...a, offs: switchedOff(a, 'phone')}
  let there: OwnExtension = {...b, offs: Object.fromEntries(Object.entries(b.offs).filter(([device]) => device !== 'phone'))}
  for (let i = 0; i < times; i++) {
    there = {...there, offs: switchedOff(there, 'tablet')}
    there = {...there, offs: switchedOn(there)}
  }
  const both = merge(off, there)
  expect(isOn(both)).toBe(false)
  expect(isOn(merge({...both, offs: switchedOn(both)}, off))).toBe(true)
}))

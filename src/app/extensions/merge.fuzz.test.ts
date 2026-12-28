import fc from 'fast-check'
import {expect, it} from 'vitest'
import type {OwnExtension} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {isOn, isSame, isTaking, merge, switchedOff, switchedOn} from './merge'

const count = fc.nat(2)
const offs = fc.dictionary(fc.constantFrom('phone', 'tablet'), fc.tuple(count, count).map(([a, b]) => [Math.max(a, b), Math.min(a, b)] as const))
const state: fc.Arbitrary<OwnExtension> = fc.record({
  id: fc.constant('one'), carried: fc.constantFrom(null, {roomId: '!a', id: 'x', eventId: '$1'}, {roomId: '!a', id: 'x', eventId: '$2'}), name: fc.constantFrom('a', 'b'), from: fc.constantFrom(null, {id: '@a:x', name: 'A', isChanged: false, isSure: true}, {id: '@a:x', name: 'A', isChanged: false, isSure: true, sentAt: 7}, {id: '@a:x', name: 'A', isChanged: true, isSure: false}), hash: fc.constantFrom('x', 'y'), at: fc.constantFrom('x', 'y'), rooms: fc.constantFrom(null, ['!a']), removed: fc.boolean(), changes: count, offs,
  takes: fc.constantFrom(null, {people: ['@a:x'], version: 'v'}, {people: ['@a:x'], version: 'v', came: 'x'}), asks: offs,
}).map(({takes, asks, ...rest}) => ({...rest, ...(takes && {takes}), ...(Object.keys(asks).length > 0 && {asks})}))

fuzz('gives all devices the same, whatever they hear first and how often', 300, fc.property(state, state, state, (a, b, c) => {
  expect(merge(a, b)).toEqual(merge(b, a))
  expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)))
  expect(isSame(merge(merge(a, b), b), merge(a, b))).toBe(true)
}))

it.each([
  ['whose it was', null], ['when it was sent', {id: '@a:x', name: 'A', isChanged: false, isSure: true}],
])('keeps %s if another achat, which doesn’t know of that, says the same without it', (_, without) => {
  const mine: OwnExtension = {id: 'one', carried: null, name: 'a', from: {id: '@a:x', name: 'A', isChanged: false, isSure: true, sentAt: 7}, hash: 'x', at: 'x', rooms: null, removed: false, changes: 1, offs: {}}
  const theirs = {...mine, from: without, offs: switchedOff(mine, 'tablet')}
  for (const both of [merge(mine, theirs), merge(theirs, mine)]) expect(both).toEqual({...theirs, from: mine.from})
  expect(isSame(mine, {...mine, from: without}), 'and the account hears of it').toBe(false)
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

fuzz('new versions ask again until somebody who knew of that said otherwise', 200, fc.property(state, state, (a, b) => {
  const {asks = {}} = a
  const asking = {...a, asks: switchedOff({offs: asks}, 'phone')}
  const {asks: theirs = {}} = b
  const there = {...b, asks: Object.fromEntries(Object.entries(theirs).filter(([device]) => device !== 'phone'))}
  const both = merge(asking, there)
  expect(isTaking(both)).toBe(false)
  expect(isTaking(merge(both, asking))).toBe(false)
}))

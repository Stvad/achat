import fc from 'fast-check'
import {expect, it} from 'vitest'
import type {CameVersion, OwnExtension} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {askedAgain, asTold, isOn, isSame, isTaking, merge, switchedOff, switchedOn, timesOf} from './merge'

const count = fc.nat(2)
const offs = fc.dictionary(fc.constantFrom('phone', 'tablet'), fc.tuple(count, count).map(([a, b]) => [Math.max(a, b), Math.min(a, b)] as const))
const counts = fc.dictionary(fc.constantFrom('phone', 'tablet'), fc.integer({min: 1, max: 2}))
const state: fc.Arbitrary<OwnExtension> = fc.record({
  id: fc.constant('one'), carried: fc.constantFrom(null, {roomId: '!a', id: 'x', eventId: '$1'}, {roomId: '!a', id: 'x', eventId: '$2'}), name: fc.constantFrom('a', 'b'), from: fc.constantFrom(null, {id: '@a:x', name: 'A', isChanged: false, isSure: true}, {id: '@a:x', name: 'A', isChanged: false, isSure: true, sentAt: 7}, {id: '@a:x', name: 'A', isChanged: true, isSure: false}), hash: fc.constantFrom('x', 'y'), at: fc.constantFrom('x', 'y'), rooms: fc.constantFrom(null, ['!a']), removed: fc.boolean(), changes: count, offs,
  version: fc.constantFrom(undefined, 'v', 'w'), kept: fc.constantFrom(undefined, '$2', '$3'), people: fc.constantFrom(null, ['@a:x'], ['@a:x', '@b:x']), knew: counts, asks: counts, came: fc.uniqueArray(fc.record({version: fc.constantFrom('u', 'v', 'w'), eventId: fc.constantFrom('$1', '$2'), nth: fc.constantFrom(2, 9, 10), isTold: fc.boolean()}), {maxLength: 3, selector: ({version}) => version}),
}).map(({version, kept, people, knew, asks, came, ...rest}) => ({
  ...rest, ...(version && {version}), ...(kept && {kept}), ...(people && {takes: {people, offs: timesOf(rest.offs), asks: knew}}), ...(Object.keys(asks).length > 0 && {asks}), ...(came.length > 0 && {came: came.map(({version: which, eventId, nth, isTold}) => (isTold ? asTold : (one: CameVersion) => one)({version: which, eventId, nth, hash: 'x', by: '@a:x', name: 'A'})).sort((x, y) => x.nth - y.nth || (x.version < y.version ? -1 : 1))}),
}))

fuzz('gives all devices the same, whatever they hear first and how often', 300, fc.property(state, state, state, (a, b, c) => {
  expect(merge(a, b)).toEqual(merge(b, a))
  expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)))
  expect(isSame(merge(merge(a, b), b), merge(a, b))).toBe(true)
}))

it('gives both devices the same when one of them wrote down that another switched it off no times', () => {
  const mine: OwnExtension = {id: 'one', carried: {roomId: '!a', id: 'x', eventId: '$1'}, name: 'a', from: null, hash: 'x', at: '', rooms: ['!a'], removed: false, changes: 1, offs: {}, takes: {people: ['@a:x'], offs: {}, asks: {}}}
  const theirs: OwnExtension = {...mine, takes: {people: ['@a:x'], offs: {phone: 0}, asks: {phone: 0}}}
  expect(merge(mine, theirs)).toEqual(merge(theirs, mine))
  expect([isSame(mine, theirs), isTaking(merge(mine, theirs))], 'and nobody has to write it down again').toEqual([true, true])
})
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

fuzz('an off or “ask again” ends a choice made without knowing of it, whatever else happened and whoever hears of it when', 300, fc.property(state, state, fc.boolean(), fc.nat(3), (a, b, isOff, more) => {
  const known = {...b, changes: b.changes + more, offs: {...b.offs, phone: a.offs.phone ?? [0, 0]}, asks: {...b.asks, phone: a.asks?.phone ?? 0}}
  const there = {...known, ...(known.takes && {takes: {...known.takes, offs: timesOf(known.offs), asks: known.asks}})}
  const ended = isOff ? {...a, offs: switchedOff(a, 'phone')} : {...a, asks: askedAgain(a, 'phone')}
  const both = merge(ended, there)
  const ofBoth = {...both, offs: switchedOn(both)}
  if (both.takes?.asks === there.takes?.asks) expect([isTaking(both), isTaking(ofBoth), isTaking(merge(ofBoth, there))]).toEqual([false, false, false])
}))
it('brings what an achat doesn’t know that has only seen the rest back to it', () => {
  const theirs: OwnExtension = {id: 'one', carried: {roomId: '!a', id: 'x', eventId: '$1'}, name: 'a', from: null, hash: 'x', at: '', rooms: ['!a'], removed: false, changes: 1, offs: {}}
  const mine: OwnExtension = {...theirs, version: 'v', takes: {people: ['@a:x'], offs: {}, asks: {phone: 1}}, asks: {phone: 1}, came: [{version: 'v', eventId: '$1', nth: 1, hash: 'x', by: '@a:x', name: 'A'}]}
  for (const both of [merge(mine, theirs), merge(theirs, mine)]) expect(both).toEqual(mine)
  expect([isTaking(mine), isSame(mine, theirs)]).toEqual([true, false])
})

fuzz('keeps that they keep theirs if another achat, which doesn’t know of that, says the same without it, and only what was decided later ends it', 200, fc.property(state, fc.boolean(), (a, isAhead) => {
  const mine = {...a, kept: '$2'}
  const {kept: _, ...without} = mine // eslint-disable-line @typescript-eslint/no-unused-vars
  const theirs: OwnExtension = {...without, changes: a.changes + (isAhead ? 1 : 0)}
  expect([isSame(mine, theirs), merge(mine, theirs).kept, merge(theirs, mine).kept]).toEqual([false, ...Array<unknown>(2).fill(isAhead ? undefined : '$2')])
}))

fuzz('no version that came is lost, and one that they’ve been told of stays told', 300, fc.property(state, state, (a, b) => {
  const {came = []} = merge(a, b)
  const all = [...a.came ?? [], ...b.came ?? []]
  expect(new Set(came.map(({version}) => version))).toEqual(new Set(all.map(({version}) => version)))
  for (const {version, told} of came) expect(!!told).toBe(all.some(each => each.version === version && each.told))
}))
it('keeps the last twenty that they’ve been told of, and all that they haven’t', () => {
  const base: OwnExtension = {id: 'one', carried: {roomId: '!a', id: 'x', eventId: '$1'}, name: 'a', from: null, hash: 'x', at: '', rooms: ['!a'], removed: false, changes: 1, offs: {}}
  const came = Array.from({length: 40}, (_, nth): CameVersion => ({version: `v${nth}`, eventId: '$', nth, hash: 'x', by: '@a:x', name: 'A'})).map(one => (one.nth === 3 ? one : asTold(one)))
  const both = merge({...base, came: came.slice(0, 25)}, {...base, came: came.slice(20)})
  expect(both.came!.map(({nth}) => nth)).toEqual([3, ...Array.from({length: 20}, (_, i) => i + 20)])
})
it('lets a version be told once more after its mark was dropped, and then for good', () => {
  const base: OwnExtension = {id: 'one', carried: {roomId: '!a', id: 'x', eventId: '$1'}, name: 'a', from: null, hash: 'x', at: '', rooms: ['!a'], removed: false, changes: 1, offs: {}}
  const versions = Array.from({length: 23}, (_, nth): CameVersion => ({version: `v${nth}`, eventId: '$', nth, hash: 'x', by: '@a:x', name: 'A'}))
  const isNews = ({came = []}: OwnExtension) => came.some(({told}) => !told)
  const [closed, phone] = [{...base, came: versions.slice(0, 1)}, {...base, came: versions.slice(1).map(asTold)}]
  const again = merge(closed, phone)
  expect(isNews(again), 'nobody knows any more that it was told').toBe(true)
  const told = {...again, came: again.came!.map(asTold)}
  const account = merge(told, again)
  for (const device of [closed, phone, again, told]) for (const both of [merge(device, account), merge(account, device)]) expect(isNews(both)).toBe(false)
  expect(merge(account, account).came, 'once all know it, it goes').toHaveLength(20)
})

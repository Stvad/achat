import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createCalls, withCalls} from './calls'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import type {Loaded} from './happenings'

// Whoever calls, and their server, choose what's in the event and when it says it was sent.

const time = fc.nat({max: 9})
const items = fc.array(fc.tuple(time, fc.boolean()), {maxLength: 12}).map(all => all.map(([timestamp, isDay], i) => item(`${i}`, {timestamp, ...(isDay && {event_id: null})})))
const calls = fc.array(time, {maxLength: 6}).map(all => all.map((timestamp, i) => item(`call${i}`, {timestamp, content: {kind: 'call_invite'}})))
const isCall = ({content}: Loaded) => content.kind === 'call_invite'

fuzz('moves nothing else, and keeps calls in order, each where the fewest are on the wrong side of it', 400, fc.property(items, calls, fc.boolean(), fc.boolean(), (items, calls, reachedStart, reachesEnd) => {
  const all = withCalls(items, calls, reachedStart, reachesEnd)
  expect(all.filter(one => !isCall(one))).toEqual(items)
  const placed = all.filter(isCall)
  expect(placed.map(({timestamp}) => timestamp)).toEqual(placed.map(({timestamp}) => timestamp).toSorted())
  for (const call of calls) {
    /** On the wrong side of it, if it were after so many. */
    const wrongAt = (place: number) => items.filter(({event_id, timestamp}, i) => event_id !== null && (timestamp <= call.timestamp) !== i < place).length
    const before = all.slice(0, all.indexOf(call)).filter(one => !isCall(one)).length
    const fewest = Math.min(...items.map((_, i) => wrongAt(i + 1)), wrongAt(0))
    if (placed.includes(call)) expect(wrongAt(before)).toBe(fewest)
    else expect((!reachedStart && wrongAt(0) === fewest) || (!reachesEnd && wrongAt(items.length) === fewest)).toBe(true)
  }
  if (!reachesEnd && items.length > 0) expect(all.at(-1)).toBe(items.at(-1))
}))

const [id, ring] = [fc.constantFrom('$a', '$b'), fc.constant({notification_type: 'ring'})]
const or = (value: fc.Arbitrary<unknown>) => fc.oneof({weight: 4, arbitrary: value}, fc.anything())
const event = fc.oneof(fc.anything(), fc.record({
  event_id: or(id), type: or(fc.constantFrom('m.rtc.notification', 'm.room.redaction')), room_id: or(fc.constant('!r:x')), sender: or(fc.constant('@a:x')),
  origin_server_ts: or(fc.double()), content: or(ring), redacts: or(id),
}))

fuzz('gets by with whatever is in an event', 200, fc.asyncProperty(fc.array(event, {maxLength: 5}), event, async (events, heard) => {
  const {engine, emit} = fakeEngine({timeline: {events: async () => events, eventItems: async () => []}})
  const warn = vi.spyOn(console, 'warn')
  const calls = createCalls({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  calls.follow('!r:x', {loads: 0, items: []})
  emit({type: 'widget_room_event', event: heard})
  await new Promise(resolve => setTimeout(resolve))
  expect(warn).not.toHaveBeenCalled()
  for (const {id, sender, timestamp} of calls.in('!r:x', [], true)) {
    expect([typeof id, typeof sender]).toEqual(['string', 'string'])
    expect(new Date(timestamp).getTime()).not.toBeNaN()
  }
}))

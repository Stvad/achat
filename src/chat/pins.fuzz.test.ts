import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createPins} from './pins'

const ROOM = '!r:x'
const id = fc.constantFrom('$a', '$b', '$c')
const change = fc.record({id, to: fc.boolean(), wait: fc.nat(3000), answer: fc.nat(4000), hear: fc.nat(4000), fails: fc.integer({min: 0, max: 5}).map(n => n === 0)})

const apply = (ids: readonly string[], one: string, to: boolean) => (ids.includes(one) === to ? ids : to ? [...ids, one] : ids.filter(each => each !== one))

fuzz('what’s pinned and unpinned in a hurry comes out as if each had waited for the one before', 60, fc.asyncProperty(fc.uniqueArray(id), fc.array(change, {maxLength: 8}), async (before, changes) => {
  vi.useFakeTimers()
  try {
    let [server, heard]: (readonly string[])[] = [before, before]
    const [asked, results]: [typeof changes, Promise<unknown>[]] = [[], []]
    const {engine, emit} = fakeEngine({
      members: {permissions: async () => ({can_pin: true})},
      timeline: {
        subscribePins: async () => ({subscription: 1, pins: {pinned_ids: heard}}),
        // As the engine does: from what it has heard, and it hears of its own change like of any other.
        setPinned: async ({event_id, pinned}: {event_id: string; pinned: boolean}) => {
          const {answer, hear, fails} = asked.find(each => each.id === event_id && each.to === pinned)!
          const next = apply(heard, event_id, pinned)
          await new Promise(resolve => setTimeout(resolve, answer))
          if (fails) throw new Error('refused')
          server = next
          setTimeout(() => {
            heard = next
            emit({type: 'pinned_view_diff', subscription: 1, changes: [{op: 'pins', pins: {pinned_ids: next}}]})
          }, hear)
          return next
        },
      },
    })
    const pins = createPins({engine, changed: async () => {}, onGap: () => {}} as unknown as ChatCore, {quotesOf: (_, ids) => ids.map(one => ({id: one, senderName: null, text: '', state: 'unknown', trustIssue: null}))})
    pins.watch(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    let expected: readonly string[] = before
    for (const each of changes) {
      // The first of the same kind decides for all of them how it goes.
      asked.push(each)
      const {fails} = asked.find(one => one.id === each.id && one.to === each.to)!
      if (!fails) expected = apply(expected, each.id, each.to)
      const message = {roomId: ROOM, eventId: each.id} as Message
      results.push((each.to ? pins.pin(message) : pins.unpin(message)).catch(() => {}))
      await vi.advanceTimersByTimeAsync(each.wait)
    }
    await vi.advanceTimersByTimeAsync(100_000)
    await Promise.all(results)
    expect(server).toEqual(expected)
    expect(pins.list(ROOM)!.map(one => one.id)).toEqual(expected.toReversed())
  } finally {
    vi.useRealTimers()
  }
}))

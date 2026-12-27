import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createPins} from './pins'

const ROOM = '!r:x'
const id = fc.constantFrom('$a', '$b', '$c')
const change = fc.record({
  id, to: fc.boolean(), by: fc.constantFrom('me', 'me', 'someone else'), wait: fc.nat(8000), read: fc.nat(4000), write: fc.nat(4000), hear: fc.nat(20_000), works: mostly,
})
const apply = (ids: readonly string[], one: string, to: boolean) => (ids.includes(one) === to ? ids : to ? [...ids, one] : ids.filter(each => each !== one))

fuzz('every pin and unpin counts, whoever made it and however late this device hears of it', 60, fc.asyncProperty(fc.uniqueArray(id), fc.array(change, {maxLength: 8}), async (before, changes) => {
  vi.useFakeTimers()
  try {
    // What everybody's changes come to, one after the other as the server gets them.
    let [server, expected]: (readonly string[])[] = [before, before]
    const mine = changes.filter(({by}) => by === 'me')
    let current: typeof changes[number]
    const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    const {engine, emit} = fakeEngine({
      members: {permissions: async () => ({can_pin: true})},
      timeline: {subscribePins: async () => ({subscription: 1, pins: {pinned_ids: before}})},
      room_state: {
        fullState: async () => {
          await later(current.read)
          return [{type: 'm.room.pinned_events', state_key: '', content: {pinned: server}}]
        },
        sendEvent: async ({content}: {content: {pinned: string[]}}) => {
          const {write, works} = current
          if (works) set(content.pinned) // Nothing can protect somebody else's change between the two, so it takes no time.
          await later(write)
          if (!works) throw new Error('refused')
        },
      },
    })
    const set = (pinned: readonly string[]) => {
      server = pinned
      const {hear} = current
      setTimeout(() => emit({type: 'pinned_view_diff', subscription: 1, changes: [{op: 'pins', pins: {pinned_ids: server}}]}), hear)
    }
    const quote = (one: string) => ({id: one, senderName: null, text: '', state: 'unknown' as const, trustIssue: null})
    const pins = createPins({engine, changed: async () => {}, onGap: () => {}, onDispose: () => {}} as unknown as ChatCore, {quotesOf: (_, ids) => ids.map(quote), lookAgain: () => {}})
    pins.watch(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    const results: Promise<unknown>[] = []
    for (const each of changes) {
      current = each
      if (each.by === 'someone else') {
        set(apply(server, each.id, each.to))
        expected = apply(expected, each.id, each.to)
      } else {
        const message = {roomId: ROOM, eventId: each.id} as Message
        const isLast = mine.at(-1) === each
        results.push((each.to ? pins.pin(message) : pins.unpin(message)).catch(() => {}))
        // One at a time here. That they wait for each other is a test of its own.
        await vi.advanceTimersByTimeAsync(each.read + each.write + (isLast ? 0 : 11_000))
        if (each.works) expected = apply(expected, each.id, each.to)
      }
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

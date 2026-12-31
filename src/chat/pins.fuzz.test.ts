import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine, refusal} from './engine.testing'
import {createPins} from './pins'
import {createReplies} from './replies'

const ROOM = '!r:x'
const KINDS = ['there', 'gone', 'locked'] as const
const id = fc.tuple(fc.constantFrom(...KINDS), fc.nat(9)).map(([kind, n]) => `$${kind}${n}`)
const step = fc.record({
  what: fc.constantFrom('pin', 'gap', 'unlock', 'lock', 'show', 'show'), ids: fc.uniqueArray(id, {maxLength: 25}), takes: fc.nat(3000), wait: fc.nat(8000),
})

fuzz('whatever is pinned, only a few are looked up at a time, and none again that’s gone', 60, fc.asyncProperty(fc.array(step, {maxLength: 10}), async steps => {
  vi.useFakeTimers()
  try {
    let [running, most, takes, isUnlocked] = [0, 0, 0, false]
    const asked = new Map<string, number>()
    const gaps: ((roomId: string) => void)[] = []
    const eventSource = async ({event_id}: {event_id: string}) => {
      most = Math.max(most, ++running)
      asked.set(event_id, (asked.get(event_id) ?? 0) + 1)
      const isLocked = event_id.startsWith('$locked') && !isUnlocked
      await new Promise(resolve => setTimeout(resolve, takes))
      running--
      if (event_id.startsWith('$gone')) throw refusal(404)
      return {source: JSON.stringify(isLocked ? {type: 'm.room.encrypted', sender: '@b:x'} : {sender: '@b:x', content: {body: event_id}}), encrypted: true, encryption: null}
    }
    const {engine, emit} = fakeEngine({
      members: {permissions: async () => ({can_pin: true}), list: async () => []},
      timeline: {eventSource, subscribePins: async () => ({subscription: 1, pins: {pinned_ids: []}})},
    })
    const core = {engine, changed: async () => {}, rooms: () => [], onGap: (act: (roomId: string) => void) => gaps.push(act), onDispose: () => {}} as unknown as ChatCore
    const replies = createReplies(core, {isEncrypted: () => true, isLoaded: () => false, read: () => null})
    const pins = createPins(core, {quotesOf: (roomId, ids) => ids.map(one => replies.quote(roomId, one, new Map())), mayPin: () => true, lookAgain: replies.lookAgain})
    pins.watch(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    const shown = new Set<string>()
    for (const each of steps) {
      takes = each.takes
      if (each.what === 'pin') emit({type: 'pinned_view_diff', subscription: 1, changes: [{op: 'pins', pins: {pinned_ids: each.ids}}]})
      if (each.what === 'gap') gaps.forEach(act => act(ROOM))
      if (each.what === 'lock' || each.what === 'unlock') {
        isUnlocked = each.what === 'unlock'
        emit({type: 'encryption_status', status: {backup_unlocked: isUnlocked}})
      }
      if (each.what === 'show') {
        const linked = pins.list(ROOM)!.filter(one => each.ids.includes(one.id))
        linked.forEach(one => shown.add(one.id))
        void replies.api.load({roomId: ROOM, replyTo: null, linked})
      }
      await vi.advanceTimersByTimeAsync(each.wait)
    }
    await vi.advanceTimersByTimeAsync(500_000)
    expect(running).toBe(0)
    expect(most).toBeLessThanOrEqual(4)
    expect([...asked.keys()].filter(one => !shown.has(one)), 'only what was on the screen').toEqual([])
    for (const one of shown) {
      expect(asked.get(one), one).toBeGreaterThan(0)
      if (one.startsWith('$gone')) expect(asked.get(one), one).toBe(1)
      if (one.startsWith('$there')) expect(replies.quote(ROOM, one, new Map()).text).toBe(one)
    }
  } finally {
    vi.useRealTimers()
  }
}))

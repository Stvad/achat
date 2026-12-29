import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {arrive, device, FRIEND, HOUR, MINUTE, stateOf, world} from './bridgedChats.testing'
import {offline, tooOften} from './engine.testing'

/** Between two old messages of the same room. */
const gap = fc.integer({min: 0, max: 9 * MINUTE})
const room = fc.record({kind: fc.constantFrom('friend', 'friend', 'friend', 'group', 'request'), gaps: fc.array(gap, {maxLength: 8}), locked: fc.boolean()})
const which = fc.nat(9)
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(1000, 15_000, 40_000, 5 * MINUTE, 11 * MINUTE, HOUR)})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('close' as const, 'open' as const, 'cut off' as const, 'connect' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('choose' as const), which, mode: fc.constantFrom('all' as const, 'mentions' as const, 'mute' as const, null)})},
  {weight: 1, arbitrary: fc.record({act: fc.constantFrom('take off the list' as const, 'answer the request' as const), which})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('trouble' as const), what: fc.constantFrom('direct' as const, 'notify' as const, 'mark' as const, 'state' as const), how: fc.constantFrom('busy', 'offline', 'no')})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('all well' as const)})},
)

fuzz('never rings for old messages, gets to every chat with a friend, and leaves what the person chose', 300, fc.asyncProperty(
  fc.array(room, {minLength: 1, maxLength: 6}), fc.array(step, {maxLength: 25}), fc.integer({min: 0, max: 15_000}), async (rooms, steps, hearsAfter) => {
    vi.useFakeTimers()
    localStorage.clear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const ids = rooms.map((_, i) => `!${i}:x`)
      const there = world(ids)
      rooms.forEach(({kind}, i) => there.state.set(ids[i], stateOf({isGroup: kind === 'group', request: kind === 'request'})))
      // What the bridge fills in comes by itself, whatever achat does.
      rooms.forEach(({gaps, locked}, i) => {
        let at = 0
        gaps.forEach((ms, n) => setTimeout(() => arrive(there, ids[i], {locked: locked && n % 2 === 1}), at += ms))
      })
      /** What the person has chosen since achat was through with a room, or before it began. */
      const chosen = new Map<string, unknown>()
      const offList = new Set<string>()
      const kinds = new Map(rooms.map(({kind}, i) => [ids[i], kind]))
      const rang: string[] = []
      there.ring = id => { if (chosen.get(id) !== 'all') rang.push(id) }
      let open: ReturnType<typeof device> | null = device(there, {hearsAfter})
      for (const each of steps) {
        const id = 'which' in each ? ids[each.which % ids.length] : ''
        if (each.act === 'wait') await vi.advanceTimersByTimeAsync(each.ms)
        else if (each.act === 'close') {
          open?.close()
          open = null
        } else if (each.act === 'open') open ??= device(there, {hearsAfter})
        else if (each.act === 'cut off') open?.cutOff()
        else if (each.act === 'connect') open?.connect()
        else if (each.act === 'choose') {
          if (each.mode) there.rules.set(id, each.mode)
          else there.rules.delete(id)
          // Without one, achat may still give it one, unless it was through with it.
          if (each.mode || there.marked.has(id)) chosen.set(id, each.mode)
          else chosen.delete(id)
        } else if (each.act === 'take off the list' && there.marked.has(id)) {
          there.direct = {[FRIEND]: (there.direct[FRIEND] ?? []).filter(other => other !== id)}
          offList.add(id)
        } else if (each.act === 'answer the request' && kinds.get(id) === 'request') {
          kinds.set(id, 'friend')
          there.state.set(id, stateOf())
        } else if (each.act === 'trouble') there.refuse = what => (what !== each.what ? null : each.how === 'busy' ? tooOften(2 * MINUTE) : each.how === 'offline' ? offline() : new Error('no'))
        else if (each.act === 'all well') there.refuse = () => null
      }
      there.refuse = () => null
      open?.close()
      device(there, {hearsAfter})
      await vi.advanceTimersByTimeAsync(3 * HOUR)
      expect(rang, 'old messages make no sound').toEqual([])
      kinds.forEach((kind, id) => {
        expect(there.direct[FRIEND]?.includes(id) ?? false, `${kind} on the list`).toBe(kind === 'friend' && !offList.has(id))
        expect(there.rules.get(id) ?? null, `what ${kind} does`).toBe(chosen.has(id) ? chosen.get(id) : kind === 'friend' ? 'all' : null)
      })
      expect(there.direct[FRIEND] ?? [], 'each once').toEqual([...new Set(there.direct[FRIEND] ?? [])])
      expect(there.most, 'one after the other').toBeLessThan(2)
    } finally {
      warn.mockRestore()
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  }))

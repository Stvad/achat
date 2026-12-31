// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createWorld, FRIEND, OWNER} from './world.testing'

// A voice message of the owner's gets edits by several people, in any order, some much later, and each can
// be pushed again at any time. It starts a session if the owner's first one calls Claude and comes soon.

const VOICE = {msgtype: 'm.audio', url: 'mxc://x/voice', 'org.matrix.msc3245.voice': {}}
const step = fc.record({who: fc.constantFrom(OWNER, OWNER, FRIEND), words: fc.constantFrom('Hey Claude, make it blue', '@Claude, make it blue', 'make it blue', 'Claude said that it’s blue'), minutes: fc.constantFrom(0, 1, 5, 10), again: fc.option(fc.nat(9))})

fuzz('counts only the first words that its sender adds, and once', 150, fc.asyncProperty(fc.array(step, {minLength: 1, maxLength: 7}), async steps => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-26')})
  try {
    const world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    world.invited.set(FRIEND, OWNER)
    const {id: voice} = await world.write(OWNER, 'v.ogg', VOICE)
    const edits: string[] = []
    let [passed, expected] = [0, null as number | null]
    for (const {who, words, minutes, again} of steps) {
      vi.setSystemTime(Date.now() + minutes * 60_000)
      passed += minutes
      const {id} = await world.edit(who, voice, {...VOICE, filename: 'v.ogg', body: words})
      edits.push(id)
      if (who === OWNER) expected ??= /^(Hey |@)/.test(words) && passed <= 15 ? 1 : 0
      if (again !== null) await world.push(edits[again % edits.length])
      expect(world.briefs).toHaveLength(expected ?? 0)
      expect(world.sent.every(({content}) => (content['m.relates_to'] as {event_id: string}).event_id === voice)).toBe(true)
    }
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

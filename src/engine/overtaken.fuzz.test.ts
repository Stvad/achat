// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {askAgainIfOvertaken} from './overtaken'

const PEOPLE = ['@alice:x', '@bob:x', '@carol:x']
const ms = fc.constantFrom(0, 1, 30, 400, 5000)
/** How long each request takes, in turn, and whether its answer gets lost. */
const way = fc.record({there: ms, back: ms, isLost: fc.constantFrom(false, false, false, false, true)})
const step = fc.record({after: ms, ask: fc.subarray(PEOPLE), change: fc.option(fc.constantFrom(...PEOPLE), {nil: null})})
const pause = (time: number) => new Promise<void>(resolve => { setTimeout(resolve, time) })

fuzz('no answer about somebody’s keys is older than one that was here before, or than the question', 300, fc.asyncProperty(fc.array(step, {minLength: 2, maxLength: 10}), fc.array(way, {minLength: 1, maxLength: 12}), async (story, ways) => {
  vi.useFakeTimers()
  try {
    const onServer = new Map(PEOPLE.map(id => [id, 0]))
    let requests = 0
    const ask = askAgainIfOvertaken(async (input, init) => {
      const {there, back, isLost} = ways[requests++ % ways.length]!
      const {device_keys: whose} = await new Request(input, init).json() as {device_keys: object}
      await pause(there)
      const answer = Object.fromEntries(Object.keys(whose).map(id => [id, onServer.get(id)!]))
      await pause(back)
      if (isLost) throw new TypeError('lost')
      return Response.json({device_keys: answer})
    })
    const known = new Map<string, number>()
    const older: string[] = []
    let open = 0
    for (const {after, ask: ids, change} of story) {
      await vi.advanceTimersByTimeAsync(after)
      if (change) onServer.set(change, onServer.get(change)! + 1)
      if (!ids.length) continue
      open++
      const atLeast = new Map(onServer)
      void ask('https://hs.example/_matrix/client/v3/keys/query', {method: 'POST', body: JSON.stringify({device_keys: Object.fromEntries(ids.map(id => [id, []]))})})
        .then(answer => answer.json() as Promise<{device_keys: Record<string, number>}>)
        .then(({device_keys: keys}) => {
          for (const [id, devices] of Object.entries(keys)) {
            if (devices < (known.get(id) ?? 0)) older.push(id)
            known.set(id, devices)
          }
          for (const id of ids) if ((known.get(id) ?? -1) < atLeast.get(id)!) older.push(`${id}, for whoever asked`)
        }, () => {}).finally(() => open--)
    }
    await vi.advanceTimersByTimeAsync(300_000)
    expect({open, older}).toEqual({open: 0, older: []})
  } finally {
    vi.useRealTimers()
  }
}))

const slow = fc.constantFrom(300, 1000, 3000, 8000)
fuzz('each question is asked once if nothing changes, and otherwise again at most once for each change', 300, fc.asyncProperty(
  fc.array(fc.record({after: fc.constantFrom(0, 50, 300, 1000), ask: fc.subarray(PEOPLE, {minLength: 1}), change: fc.option(fc.constantFrom(...PEOPLE), {nil: null, freq: 2})}), {minLength: 10, maxLength: 60}),
  fc.nat(8), fc.array(fc.record({there: slow, back: slow}), {minLength: 1, maxLength: 8}), async (story, most, ways) => {
    vi.useFakeTimers()
    try {
      const onServer = new Map(PEOPLE.map(id => [id, 0]))
      let [requests, changes] = [0, 0]
      const ask = askAgainIfOvertaken(async (input, init) => {
        const {there, back} = ways[requests++ % ways.length]!
        const {device_keys: whose} = await new Request(input, init).json() as {device_keys: object}
        await pause(there)
        const answer = Object.fromEntries(Object.keys(whose).map(id => [id, onServer.get(id)!]))
        await pause(back)
        return Response.json({device_keys: answer})
      })
      const longest = 5 * Math.max(...ways.map(({there, back}) => there + back))
      const took: number[] = []
      let failed = 0
      for (const {after, ask: ids, change} of story) {
        await vi.advanceTimersByTimeAsync(after)
        if (change && changes < most) {
          onServer.set(change, onServer.get(change)! + 1)
          changes++
        }
        const began = Date.now()
        void ask('https://hs.example/_matrix/client/v3/keys/query', {method: 'POST', body: JSON.stringify({device_keys: Object.fromEntries(ids.map(id => [id, []]))})})
          .then(() => {}, () => { failed++ }).finally(() => took.push(Date.now() - began))
      }
      await vi.advanceTimersByTimeAsync(longest + 1000)
      expect(took, 'all of them have ended').toHaveLength(story.length)
      expect(Math.max(...took)).toBeLessThanOrEqual(longest)
      expect(requests).toBeLessThanOrEqual(story.length * (1 + Math.min(changes, 4)))
      if (changes < 5) expect(failed, 'nobody hears of a failure').toBe(0)
    } finally {
      vi.useRealTimers()
    }
  }))

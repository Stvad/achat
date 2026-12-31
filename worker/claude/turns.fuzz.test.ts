// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {ADMIN, createWorld, FRIEND, OWNER, STRANGER} from './world.testing'

// Several people ask, talk and say “stop” in one thread, in any order, while sessions come and go. Whoever may ask
// starts a session if none is there. A session gets as its asker's words only those of whoever started it and the
// owner's. Nobody else than those two stops it, and no “@Claude” of somebody who may ask gets lost.

const step = fc.record({
  who: fc.constantFrom(OWNER, FRIEND, ADMIN, STRANGER),
  act: fc.constantFrom('ask', 'ask', 'write', 'stop', 'ask to stop', 'call', 'leave', 'leave', 'wait'),
})

fuzz('has everybody who may ask go on in the same thread', 100, fc.asyncProperty(fc.constantFrom(OWNER, FRIEND), fc.array(step, {maxLength: 20}), async (first, steps) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-31')})
  try {
    const world = createWorld({dailyLimit: 100})
    vi.stubGlobal('fetch', world.fakeFetch)
    for (const person of [FRIEND, ADMIN]) world.invited.set(person, OWNER)
    const {id: thread} = await world.write(first, '@Claude message by nobody')
    const authors = new Map<string, string>()
    const got = new Set<string>()
    let [asker, seen, isThere] = [first, 0, true]
    const call = async (state: string) => {
      const {follow_ups: news, stop} = await world.session({seen, state}) as {follow_ups: {id: number; text: string}[]; stop: boolean}
      for (const {id, text} of news) {
        const [, mark, words] = /^(\(by somebody else[^)]*\) )?(.*)$/.exec(text)!
        const by = authors.get(words)!
        expect(mark, text).toBe([asker, OWNER].includes(by) ? undefined : by === STRANGER ? '(by somebody else) ' : '(by somebody else who may steer) ')
        got.add(words)
        seen = id
      }
      if (stop || (state === 'leaving' && !news.length)) isThere = false
    }
    for (const [i, {who, act}] of steps.entries()) {
      vi.setSystemTime(Date.now() + 1000)
      if (act === 'wait') {
        vi.setSystemTime(Date.now() + 25 * 60_000)
        await world.checkUp()
        isThere = false
        continue
      }
      if (act === 'call' || act === 'leave') {
        if (isThere) await call(act === 'leave' ? 'leaving' : 'listening')
        continue
      }
      const words = act === 'stop' ? 'stop' : act === 'ask to stop' ? '@Claude stop' : `${act === 'ask' ? '@Claude ' : ''}message ${i}`
      const isStop = act.endsWith('stop')
      if (isStop && ![asker, OWNER].includes(who)) continue // the unit tests have what it says then
      authors.set(words, who)
      const before = world.briefs.length
      const {id} = await world.write(who, words, {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
      await world.push(id)
      const starts = act === 'ask' && !isThere && who !== STRANGER
      expect(world.briefs.length - before, `${who}: ${words}`).toBe(starts ? 1 : 0)
      if (starts) {
        expect(world.briefs.at(-1)).toMatchObject({request: words})
        got.add(words)
        ;[asker, seen, isThere] = [who, 0, true]
      } else if (isStop) isThere = false
    }
    const kept = JSON.stringify(world.rows('SELECT text FROM claude_follow_ups'))
    for (const [words, who] of authors) if (who !== STRANGER && words.startsWith('@Claude message') && !got.has(words)) expect(kept).toContain(words)
    for (const {asker: by, stop_at: at} of world.rows('SELECT asker, stop_at FROM claude_runs') as {asker: string; stop_at: number | null}[])
      if (at !== null) expect([by, OWNER].some(who => steps.some(each => each.who === who && each.act.endsWith('stop')))).toBe(true)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

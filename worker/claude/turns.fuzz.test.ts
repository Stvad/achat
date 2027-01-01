// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {ADMIN, createWorld, FRIEND, OWNER, STRANGER} from './world.testing'

// Several people ask, talk and say “stop” in one thread, in any order, while sessions come and go. Whoever may ask
// starts a session if none is there. A session gets as its asker's words only those of whoever started it and the
// owner's. Nobody else than those two stops it, a “stop” reaches all that its writer asked for, and no “@Claude” of somebody who may ask gets lost.

const MARKED = /^(\(by somebody else[^)]*\) )?(.*)$/
const step = fc.record({
  who: fc.constantFrom(OWNER, FRIEND, ADMIN, STRANGER),
  act: fc.constantFrom('ask', 'ask', 'write', 'stop', 'ask to stop', 'call', 'leave', 'leave', 'wait'),
})

fuzz('has everybody who may ask go on in the same thread', 300, fc.asyncProperty(fc.constantFrom(OWNER, FRIEND), fc.array(step, {maxLength: 20}), async (first, steps) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-31')})
  try {
    const world = createWorld({dailyLimit: 100})
    vi.stubGlobal('fetch', world.fakeFetch)
    for (const person of [FRIEND, ADMIN]) world.invited.set(person, OWNER)
    const {id: thread} = await world.write(first, '@Claude message by nobody')
    const authors = new Map<string, string>()
    const got = new Set<string>()
    let [asker, seen, isThere] = [first, 0, true]
    const stopped = () => world.rows('SELECT id, asker FROM claude_runs WHERE stop_at IS NOT NULL') as {id: string; asker: string}[]
    const call = async (state: string) => {
      const {follow_ups: news, stop} = await world.session({seen, state}) as {follow_ups: {id: number; text: string}[]; stop: boolean}
      for (const {id, text} of news) {
        const [, mark, words] = MARKED.exec(text)!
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
      // Each one different.
      const words = `${act.startsWith('ask') ? '@Claude ' : ''}${act.endsWith('stop') ? `stop${'!'.repeat(i)}` : `message ${i}`}`
      const wasStopped = stopped().map(({id}) => id)
      authors.set(words, who)
      const before = world.briefs.length
      const {id} = await world.write(who, words, {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
      await world.push(id)
      const starts = act === 'ask' && !isThere && who !== STRANGER
      expect(world.briefs.length - before, `${who}: ${words}`).toBe(starts ? 1 : 0)
      if (starts) {
        expect(world.briefs.at(-1)).toMatchObject({request: words})
        const {earlier_requests_in_this_thread: earlier} = world.briefs.at(-1) as {earlier_requests_in_this_thread: {said_since: {who: string; text: string}[]}[]}
        for (const {who: whose, text} of earlier.flatMap(({said_since: said}) => said)) {
          const [, mark, said] = MARKED.exec(text)!
          const by = authors.get(said)!
          expect(whose, text).toBe(by === who ? 'they' : by === OWNER ? 'the owner' : 'somebody else')
          if (by === who) expect(mark, text).toBeUndefined()
          if (by === STRANGER) expect(mark, text).toBe('(by somebody else) ')
        }
        got.add(words)
        ;[asker, seen, isThere] = [who, 0, true]
      } else if (act.endsWith('stop') && [asker, OWNER].includes(who)) isThere = false
      for (const run of stopped()) if (!wasStopped.includes(run.id)) expect([run.asker, OWNER], words).toContain(who)
      const unstopped = world.rows('SELECT asker FROM claude_runs WHERE stop_at IS NULL') as {asker: string}[]
      if (act.endsWith('stop') && who !== STRANGER) for (const {asker: whose} of unstopped) expect([whose, OWNER], words).not.toContain(who)
    }
    const kept = (world.rows('SELECT text FROM claude_follow_ups') as {text: string}[]).map(({text}) => MARKED.exec(text)![2])
    for (const [words, who] of authors) if (who !== STRANGER && words.startsWith('@Claude message') && !got.has(words)) expect(kept).toContain(words)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

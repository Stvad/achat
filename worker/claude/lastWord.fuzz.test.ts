// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
import {createOverlap, failing, order} from './overlapping.testing'
import {ADMIN, createWorld, OWNER} from './world.testing'

// Whatever happened to a pull request, with looks at the same time and requests that failed: once it has been
// quiet for some hours, people can go by what Claude said last.

const HOUR = 60 * 60 * 1000
const ASKS = /put a ✅ on this message/
/** What says how a pull request is. The rest is in passing. */
const TELLS = /put a ✅ on this message|There’s a ✅|can’t go in|won’t go in|Not ready|no longer counts|haven’t merged|looked into|up to date, because|merged/i

/** No message that got through without our knowing it: that one is only found again as long as the same is still true. */
const refused = failing.map(one => ({...one, how: 'refused' as const}))
const step = fc.record({
  act: fc.constantFrom('push', 'passed', 'passed', 'passed', 'failed', 'failed', 'running', 'close', 'close', 'draft', 'mainMoves', 'mainMovesBack', 'conflict', 'leave', 'tick', 'wait'),
  looks: fc.constantFrom(0, 1, 1, 1, 1, 2), pick: fc.nat(5), minutes: fc.constantFrom(1, 1, 30, 200), picks: order({maxLength: 12}), trouble: fc.oneof({weight: 3, arbitrary: fc.constant(undefined)}, {weight: 1, arbitrary: refused}),
})

fuzz('says last how it is, and merges on a ✅ on the message that asks for one', 40, fc.asyncProperty(fc.constantFrom(true, true, false), fc.array(step, {minLength: 1, maxLength: 9}), mostly, fc.boolean(), async (isAsked, steps, endsWell, passesAtOnce) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  const {run} = createOverlap(world)
  try {
    if (isAsked) await world.write(OWNER, '@Claude show the weekday')
    if (passesAtOnce) world.checks = 'success'
    await world.openPull(isAsked ? {} : {head: {ref: 'claude/other', sha: 'sha-0', repo: {full_name: 'Stvad/achat'}}})
    const [plain] = world.files
    world.files = [{...plain, patch: '+0'}]
    const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
    let commits = 0
    for (const {act, looks, pick, minutes, picks, trouble} of steps) {
      const pull = world.pull!
      if (pull.merged_at) break
      vi.setSystemTime(Date.now() + minutes * 60_000)
      const calls: (() => Promise<unknown>)[] = Array.from({length: looks}, () => look)
      if (act === 'push') {
        pull.head.sha = `sha-${++commits}`
        Object.assign(world, {checks: 'running', hasConflict: false})
      } else if (act === 'passed' || act === 'failed' || act === 'running') world.checks = act === 'passed' ? 'success' : act === 'failed' ? 'failure' : 'running'
      else if (act === 'close') pull.state = pull.state === 'open' ? 'closed' : 'open'
      else if (act === 'draft') pull.draft = !pull.draft
      else if (act === 'mainMoves' || act === 'mainMovesBack') world.files = [{...plain, patch: act === 'mainMoves' ? '+1' : '+0'}]
      else if (act === 'conflict') world.hasConflict = true
      else if (act === 'leave' && isAsked) await world.session({state: 'leaving', seen: 99})
      else if (act === 'wait') calls.push(() => world.checkUp())
      else if (act === 'tick' && world.sent.length) {
        const id = world.put(ADMIN, {'m.relates_to': {rel_type: 'm.annotation', event_id: world.sent.at(-1 - pick % Math.min(3, world.sent.length))!.id, key: '✅'}}, 'm.reaction')
        calls.push(() => world.push(id))
      }
      await run(calls, picks, trouble)
    }
    if (endsWell && !world.pull!.merged_at) {
      Object.assign(world.pull!, {state: 'open', draft: false})
      Object.assign(world, {checks: 'success', hasConflict: false})
    }
    await world.nextMinute()
    for (let hour = 0; hour < 2; hour++) {
      vi.setSystemTime(Date.now() + HOUR)
      await world.checkUp()
    }
    const log = world.said.map(({text}) => text.replace(/\n│.*/g, '')).join('\n---\n')
    const pull = world.pull!
    const last = world.said.findLast(({text}) => TELLS.test(text) && !text.startsWith('There’s a newer result'))
    if (pull.merged_at) {
      expect(last?.text, log).toMatch(/merged/i)
      return
    }
    const canGoIn = pull.state === 'open' && !pull.draft && world.checks === 'success' && !world.hasConflict
    if (!canGoIn) {
      if (pull.state !== 'open' || !isAsked && world.checks !== 'running') expect(last?.text ?? '', log).not.toMatch(/put a ✅ on this message|There’s a ✅/)
      return
    }
    expect(last?.text ?? '', log).toMatch(ASKS)
    await world.react(OWNER, last!.id)
    expect(world.merges, `${log}\n--- then a ✅ on\n${world.shown(last!.id)}\n${world.last().body}`).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

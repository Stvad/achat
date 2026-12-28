// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
import {createOverlap, failing, order} from './overlapping.testing'
import {createWorld, OWNER} from './world.testing'

// Whatever happened to a pull request, with looks at the same time and requests that failed: once it has been
// quiet for some hours, people can go by what Claude said last.

const HOUR = 60 * 60 * 1000
const ASKS = /needs the owner’s approval/
/** What says how a pull request is. The rest is in passing. */
const TELLS = /needs the owner’s approval|The owner approved it|can’t go in|won’t go in|Not ready|no longer counts|haven’t merged|looked into|up to date, because|merged/i

/** To the owner, about an approval of theirs. It says nothing of how the pull request is, but for whoever closed it. */
const LOST = /owner’s approval no longer counts|last approval no longer counts|won’t go in/
const NOTE = /^The owner’s approval no longer counts/

/** No message that got through without our knowing it: that one is only found again as long as the same is still true. */
const refused = failing.map(one => ({...one, how: 'refused' as const}))
const step = fc.record({
  act: fc.constantFrom('push', 'passed', 'passed', 'passed', 'failed', 'failed', 'running', 'close', 'close', 'draft', 'mainMoves', 'mainMovesBack', 'conflict', 'leave', 'sign', 'wait'),
  looks: fc.constantFrom(0, 1, 1, 1, 1, 2), minutes: fc.constantFrom(1, 1, 30, 200), picks: order({maxLength: 12}), trouble: fc.oneof({weight: 3, arbitrary: fc.constant(undefined)}, {weight: 1, arbitrary: refused}),
})

fuzz('says last how it is, without asking twice, and merges when the owner approves what it asks for', 40, fc.asyncProperty(fc.constantFrom(true, true, false), fc.array(step, {minLength: 1, maxLength: 9}), mostly, fc.boolean(), async (isAsked, steps, endsWell, passesAtOnce) => {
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
    /** How much had been said when the owner approved it last while the checks ran. */
    let approvedAt = null as number | null
    for (const {act, looks, minutes, picks, trouble} of steps) {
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
      else if (act === 'sign') {
        const page = await world.openPage()
        if (page) calls.push(async () => { if (await world.sign(page).catch(() => 'not now') === null) approvedAt = world.sent.length })
      }
      await run(calls, picks, trouble)
    }
    if (endsWell && !world.pull!.merged_at) {
      Object.assign(world.pull!, {state: 'open', draft: false})
      Object.assign(world, {checks: 'success', hasConflict: false})
    }
    await world.nextMinute()
    for (let hour = 0; hour < (approvedAt === null ? 2 : 5); hour++) {
      vi.setSystemTime(Date.now() + HOUR)
      await world.checkUp()
    }
    const [asking, corrected] = [ASKS, /^The pull request can’t go in|won’t go in/].map(words => world.sent.filter(({body}) => words.test(body)).length)
    const log = world.said.map(({text}) => text.replace(/\n│.*/g, '')).join('\n---\n')
    const pull = world.pull!
    const last = world.said.findLast(({text}) => TELLS.test(text) && !NOTE.test(text))
    if (pull.merged_at) {
      expect(last?.text, log).toMatch(/merged/i)
      return
    }
    expect(asking, `asked in one message, or in another after the thread was told that it can’t go in\n${log}`).toBeLessThanOrEqual(1 + corrected)
    // Nobody waits for something that they approved without a word.
    if (approvedAt !== null && !world.rows('SELECT pull FROM claude_signed').length)
      expect(world.sent.slice(approvedAt).filter(({body, content}) => LOST.test(body) && JSON.stringify(content['m.mentions']).includes(OWNER)).length, log).toBeGreaterThan(0)
    const canGoIn = pull.state === 'open' && !pull.draft && world.checks === 'success' && !world.hasConflict
    if (!canGoIn) {
      if (pull.state !== 'open' || !isAsked && world.checks !== 'running') expect(last?.text ?? '', log).not.toMatch(/needs the owner’s approval|The owner approved it/)
      return
    }
    expect(last?.text ?? '', log).toMatch(ASKS)
    await world.sign()
    expect(world.merges, log).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

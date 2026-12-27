// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Approved} from '../../merge/door'
import {ADMIN, createWorld, FRIEND, OWNER} from './world.testing'

// An approval while the checks run, and everything that can happen between it and the merge.

const step = fc.record({
  act: fc.constantFrom('push', 'mainMoves', 'reword', 'checksPass', 'checksPass', 'checksFail', 'checksRun', 'draft', 'ready', 'conflict', 'close', 'write', 'stop', 'speak', 'tick', 'sign', 'sign', 'sign', 'sign', 'remove', 'hourly', 'homeserverFails', 'mergeRefused'),
  who: fc.constantFrom(OWNER, OWNER, ADMIN, FRIEND), pick: fc.nat(20), heard: fc.integer({min: 0, max: 3}).map(n => n > 0),
})

fuzz('merges only what a device signed that is still in, with nothing written since', 80, fc.asyncProperty(fc.array(step, {maxLength: 30, size: 'max'}), async steps => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    const {id: thread} = await world.write(OWNER, '@Claude show the weekday')
    let [commits, moves, wordings, writtenAt] = [0, 0, 0, 0]
    const [plain] = world.files
    const now = () => `${world.pull?.head.sha} ${moves} ${wordings}`
    /** What was true when each page came up. */
    const pages = new Map<string, string>()
    let kept = null as null | {on: string; at: number}
    let device = 0
    await world.openPull({head: {ref: `claude/ask-${world.runId()}`, sha: 'sha-0', repo: {full_name: 'Stvad/achat'}}})
    for (const {act, who, pick, heard} of steps) {
      vi.setSystemTime(Date.now() + 1000)
      const shown = JSON.stringify(await world.openPage())
      if (shown !== 'null' && !pages.has(shown)) pages.set(shown, now())
      let signed: string | null = null
      const before = world.merges.length
      const pull = world.pull!
      if (act === 'push') {
        pull.head.sha = `sha-${++commits}`
        world.checks = 'running'
        world.hasConflict = false
      } else if (act === 'mainMoves') world.files = [{...plain, patch: `+${++moves}`}]
      else if (act === 'reword') pull.body = `## What changed\nWording ${++wordings}`
      else if (act === 'checksPass' || act === 'checksFail' || act === 'checksRun') world.checks = act === 'checksPass' ? 'success' : act === 'checksFail' ? 'failure' : 'running'
      else if (act === 'draft' || act === 'ready') pull.draft = act === 'draft'
      else if (act === 'conflict') world.hasConflict = true
      else if (act === 'close') pull.state = pull.merged_at || pull.state === 'open' ? 'closed' : 'open'
      else if (act === 'homeserverFails') world.refusesMessages = 1 + pick % 2
      else if (act === 'mergeRefused') world.mergeAnswers = [405, 409, 502].slice(0, 1 + pick % 3)
      else if (act === 'write' || act === 'stop') {
        // Only the owner may ask here.
        writtenAt = Date.now()
        await world.write(OWNER, act === 'stop' ? 'stop' : 'wait', {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
      } else if (act === 'speak') {
        writtenAt = Date.now()
        world.put(who, {msgtype: 'm.audio', body: 'voice.ogg', 'm.relates_to': {rel_type: 'm.thread', event_id: thread}})
      } else if (act === 'remove') {
        world.rows('DELETE FROM merge_passkeys RETURNING id')
        device++
        kept = null
      } else if (act === 'hourly') await world.checkUp()
      else if (act === 'tick') await world.react(who, world.sent[world.sent.length - 1 - pick % Math.min(4, world.sent.length)].id)
      else if (act === 'sign' && pages.size) {
        const [page, was] = [...pages][pages.size - 1 - pick % Math.min(3, pages.size)]
        signed = was
        if (await world.sign(JSON.parse(page) as Approved, `device-${device}`).catch(() => 'away') === null) kept = {on: was, at: Date.now()}
      }
      if (!['hourly', 'sign', 'tick', 'remove', 'homeserverFails', 'mergeRefused', 'write', 'stop'].includes(act) && heard) {
        await world.webhook('pull_request', {pull_request: {number: 12}})
        // Whatever we could say about it then.
        const isBad = world.checks === 'failure' || pull.draft || world.hasConflict || pull.state !== 'open'
        if (isBad && world.merges.length === before) kept = null
      }
      if (world.merges.length === before) continue
      const counts = signed === now() || (kept !== null && kept.on === now() && kept.at >= writtenAt)
      expect(counts, `${act} merged ${now()}`).toBe(true)
      expect([world.checks, pull.draft, world.hasConflict, world.merges.at(-1)!.sha]).toEqual(['success', false, false, pull.head.sha])
    }
    expect(world.merges.length).toBeLessThanOrEqual(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

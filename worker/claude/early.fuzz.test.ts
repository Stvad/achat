// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {RESULT} from './results'
import {ADMIN, createWorld, FRIEND, OWNER} from './world.testing'

// A ✅ while the checks run, and everything that can happen between it and the merge.

const step = fc.record({
  act: fc.constantFrom('push', 'mainMoves', 'reword', 'checksPass', 'checksPass', 'checksFail', 'checksRun', 'draft', 'ready', 'conflict', 'close', 'write', 'stop', 'speak', 'tick', 'tick', 'tick', 'tick', 'takeBack', 'takeBack', 'digUp', 'hourly', 'homeserverFails', 'mergeRefused'),
  who: fc.constantFrom(OWNER, OWNER, ADMIN, FRIEND), pick: fc.nat(20), heard: fc.integer({min: 0, max: 3}).map(n => n > 0), pushed: fc.boolean(),
})
interface Tick {id: string; who: string; on: string; at: number; wasEarly: boolean; isThere: boolean; isOver: boolean}

fuzz('merges only what a ✅ was put on that is still there, with nothing written since', 80, fc.asyncProperty(fc.array(step, {maxLength: 30, size: 'max'}), async steps => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    const {id: thread} = await world.write(OWNER, '@Claude show the weekday')
    let [commits, moves, wordings, writtenAt] = [0, 0, 0, 0]
    const [plain] = world.files
    const now = () => `${world.pull?.head.sha} ${moves} ${wordings}`
    const seen = new Map<string, string>()
    const note = () => { for (const {id} of world.sent) if (!seen.has(id)) seen.set(id, now()) }
    const ticks: Tick[] = []
    await world.openPull({head: {ref: `claude/ask-${world.runId()}`, sha: 'sha-0', repo: {full_name: 'Stvad/achat'}}})
    for (const {act, who, pick, heard, pushed} of steps) {
      vi.setSystemTime(Date.now() + 1000)
      note()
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
      } else if (act === 'takeBack' && ticks.length) {
        const tick = ticks[pick % ticks.length]
        tick.isThere = false
        world.events.get(tick.id)!.content = {}
      } else if (act === 'digUp' && ticks.length) await world.push(ticks[pick % ticks.length].id)
      else if (act === 'hourly') await world.checkUp()
      else if (act === 'tick') {
        const target = world.sent[world.sent.length - 1 - pick % Math.min(4, world.sent.length)]
        const id = world.put(who, {'m.relates_to': {rel_type: 'm.annotation', event_id: target.id, key: '✅'}}, 'm.reaction')
        if (RESULT in target.content) ticks.push({id, who, on: seen.get(target.id)!, at: Date.now(), wasEarly: (target.content[RESULT] as {early?: boolean}).early === true, isThere: true, isOver: false})
        if (pushed || world.checks === 'success') await world.push(id)
      }
      if (!['hourly', 'digUp', 'tick', 'takeBack', 'homeserverFails', 'mergeRefused', 'write', 'stop'].includes(act) && heard) {
        await world.webhook('pull_request', {pull_request: {number: 12}})
        // Whatever we could say about it then.
        const isBad = world.checks === 'failure' || pull.draft || world.hasConflict || pull.state !== 'open'
        if (isBad && world.merges.length === before) for (const tick of ticks) tick.isOver ||= tick.wasEarly
      }
      if (world.merges.length === before) continue
      const counting = ticks.filter(tick => tick.isThere && !tick.isOver && tick.at >= writtenAt && tick.who !== FRIEND && tick.on === now())
      expect(counting.length, `${act} merged ${now()}`).toBeGreaterThan(0)
      if (act !== 'tick' && act !== 'digUp') expect(counting.some(({wasEarly}) => wasEarly)).toBe(true)
      expect([world.checks, pull.draft, world.hasConflict, world.merges.at(-1)!.sha]).toEqual(['success', false, false, pull.head.sha])
    }
    expect(world.merges.length).toBeLessThanOrEqual(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

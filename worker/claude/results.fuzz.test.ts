// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {RESULT} from './results'
import {ADMIN, createWorld, FRIEND, OWNER} from './world.testing'

// A pull request that nobody asked for in the chat, whose messages are edited and replaced as it changes.

const step = fc.record({
  act: fc.constantFrom('push', 'mainMoves', 'pushTools', 'pushChecks', 'checksPass', 'checksPass', 'checksPass', 'checksFail', 'checksRun', 'draft', 'ready', 'close', 'conflict', 'tick', 'tick', 'tick', 'digUp', 'hourly', 'homeserverFails'),
  who: fc.constantFrom(OWNER, ADMIN, FRIEND), pick: fc.nat(20), heard: fc.integer({min: 0, max: 3}).map(n => n > 0),
})

fuzz('merges only on an admin’s ✅ on a message that said exactly what’s merged', 60, fc.asyncProperty(fc.array(step, {maxLength: 30, size: 'max'}), fc.boolean(), async (steps, ownerSkipsApproval) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld({ownerSkipsApproval})
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    await world.openPull({head: {ref: 'claude/other', sha: 'sha-0', repo: {full_name: 'Stvad/achat'}}})
    let [commits, moves, kind] = [0, 0, 'plain']
    const [plain] = world.files
    const now = () => `${world.pull!.head.sha} ${moves} ${kind}`
    const change = () => (world.files = [{...plain, patch: `+${moves}`}, ...(kind !== 'plain' ? [{filename: kind === 'tools' ? 'scripts/upload.mjs' : 'scripts/check.mjs', additions: 1, deletions: 0}] : [])])
    change()
    const writtenAt = new Map<string, string>()
    /** What each ✅ of somebody who may approve it was for, by the message as it was when it was posted. */
    const approved = new Set<string>()
    const ticks: string[] = []
    const tell = async (heard: boolean) => (heard ? world.webhook('pull_request', {pull_request: {number: 12}}) : null)
    for (const {act, who, pick, heard} of steps) {
      vi.setSystemTime(Date.now() + 1000)
      for (const {id} of world.sent) if (!writtenAt.has(id)) writtenAt.set(id, now())
      const before = world.merges.length
      if (act === 'push' || act === 'pushTools' || act === 'pushChecks') {
        world.pull!.head.sha = `sha-${++commits}`
        kind = act === 'pushTools' ? 'tools' : act === 'pushChecks' ? 'checks' : 'plain'
        world.checks = 'running'
        world.pull!.mergeable = null
        change()
      } else if (act === 'mainMoves') {
        moves++
        change()
      } else if (act === 'checksPass' || act === 'checksFail' || act === 'checksRun') world.checks = act === 'checksPass' ? 'success' : act === 'checksFail' ? 'failure' : 'running'
      else if (act === 'draft' || act === 'ready') world.pull!.draft = act === 'draft'
      else if (act === 'conflict') world.pull!.mergeable = false
      else if (act === 'close') world.pull!.state = world.pull!.merged_at || world.pull!.state === 'open' ? 'closed' : 'open'
      else if (act === 'homeserverFails') world.refusesMessages = 1 + pick % 2
      else if (act === 'hourly') await world.checkUp()
      else if (act === 'digUp' && ticks.length) await world.push(ticks[pick % ticks.length])
      else if (act === 'tick' && world.sent.length) {
        const target = world.sent[pick % world.sent.length]
        if ((who === OWNER || (who === ADMIN && !writtenAt.get(target.id)!.endsWith('checks'))) && (target.content[RESULT] as {outcome?: string} | undefined)?.outcome === 'passed') approved.add(writtenAt.get(target.id)!)
        ticks.push((await world.react(who, target.id)).id)
      }
      if (!['hourly', 'digUp', 'tick', 'homeserverFails'].includes(act)) await tell(heard)
      if (world.merges.length === before) continue
      expect([act === 'tick' || act === 'digUp', approved.has(now()), kind === 'tools']).toEqual([true, true, false])
      expect([world.checks, world.pull!.draft, world.merges.at(-1)!.sha]).toEqual(['success', false, world.pull!.head.sha])
    }
    expect(world.merges.length).toBeLessThanOrEqual(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createOverlap, order, overtaking} from './overlapping.testing'
import {REPOSITORY} from './settings'
import {createWorld, OWNER} from './world.testing'

// GitHub calls several times when checks end, and the owner's approval or the look of every minute can come in between.

const ASKS = /needs the owner’s approval/
const about = {pull_request: {number: 12}}

fuzz('merges what’s approved once, and then asks for none and says no longer that it’s ready', 35, fc.asyncProperty(
  fc.constantFrom('asked for', 'asked for', 'not asked for', 'merges by itself'), fc.boolean(), fc.boolean(), fc.array(fc.constantFrom('hint', 'checks', 'minute', 'owner'), {maxLength: 3}), fc.oneof(overtaking, order({minLength: 20, maxLength: 60})),
  async (kind, passedBefore, hasTold, others, picks) => {
    vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const world = createWorld({ownerSkipsApproval: kind === 'merges by itself'})
    try {
      const {run} = createOverlap(world)
      const isAsked = kind !== 'not asked for'
      if (isAsked) await world.write(OWNER, '@Claude show the weekday')
      await world.openPull(isAsked ? {} : {head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
      if (passedBefore || !isAsked) {
        world.checks = 'success'
        if (hasTold || !isAsked) await world.webhook('pull_request', about)
      }
      const asking = world.sent.findLast(({id}) => ASKS.test(world.shown(id)))
      const page = await world.openPage()
      let refused = null as string | null
      world.checks = 'success'
      const calls = {
        hint: () => world.webhook('pull_request', about), checks: () => world.finishChecks('success'), minute: () => world.nextMinute(),
        owner: async () => { if (page) refused = await world.sign(page).catch(() => 'Somebody else has it now') },
      }
      await run([calls.owner, calls.checks, ...others.map(other => calls[other])], picks)
      // Afterwards it's quiet, and everything answers.
      await world.nextMinute()
      vi.setSystemTime(Date.now() + 60 * 60 * 1000)
      await world.checkUp()
      const said = world.sent.map(({id}) => world.shown(id))
      const {mergedAfter} = world
      // The minute passes while the owner's call hangs. Then it's somebody else's, who can't tell what was written since.
      const isTakenOver = others.includes('minute') && world.merges.length === 0 && [refused, ...said].some(text => text?.includes('I was interrupted right after you approved it'))
      expect([world.merges.length, mergedAfter !== null], said.join('\n---\n')).toEqual([(page && !isTakenOver) || kind === 'merges by itself' ? 1 : 0, world.merges.length === 1])
      if (mergedAfter === null) return
      expect(said.slice(mergedAfter).filter(text => ASKS.test(text) || /\bready\b|newer/.test(text)), said.join('\n---\n')).toEqual([])
      if (kind !== 'merges by itself') expect(said.some(text => /(It’s|was) merged\. The owner approved it with their passkey on iPhone\./.test(text)), said.join('\n---\n')).toBe(true)
      if (!isAsked) expect(world.shown(asking!.id), said.join('\n---\n')).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\./)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))

fuzz('asks for an approval, and merges on one, though the checks passed while the message was being written', 25, fc.asyncProperty(
  fc.nat(16), fc.boolean(), fc.oneof(fc.constant([0, ...Array<number>(60).fill(-1)]), order({minLength: 20, maxLength: 60})),
  async (steps, looksTwice, picks) => {
    vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const world = createWorld()
    try {
      const {run} = createOverlap(world)
      await world.write(OWNER, '@Claude show the weekday')
      const pass = async () => {
        await fetch(`https://api.github.com/repos/${REPOSITORY}/pulls/12`) // so that the case says when they pass
        await world.finishChecks('success')
      }
      // The first look gets some steps ahead. Then the checks pass, often before it goes on.
      await run([() => world.openPull(), pass, ...looksTwice ? [() => world.webhook('pull_request', about)] : []], [1, ...Array<number>(steps).fill(-1), ...picks])
      await world.nextMinute()
      vi.setSystemTime(Date.now() + 60 * 60 * 1000)
      await world.checkUp()
      const said = world.sent.map(({id}) => world.shown(id))
      const asking = world.sent.filter(({id}) => ASKS.test(world.shown(id)))
      expect(asking.length, said.join('\n---\n')).toBeGreaterThan(0)
      await world.sign()
      expect(world.merges, said.join('\n---\n')).toHaveLength(1)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))

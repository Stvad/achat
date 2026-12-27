// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createWorld, finding, OWNER} from './world.testing'

// Findings of an automatic review, and everything that can happen before, meanwhile and after.

const step = fc.record({
  act: fc.constantFrom('find', 'find', 'findLess', 'strangerWrites', 'push', 'reword', 'checksPass', 'checksPass', 'checksPass', 'checksFail', 'checksRun', 'draft', 'ready', 'conflict', 'leave', 'speak', 'stop', 'writeOwner', 'sign', 'sign', 'minutes', 'hours', 'hourly', 'startFails', 'homeserverFails', 'githubFails'),
  heard: fc.boolean(),
})

fuzz('tells each finding once, in two rounds at most, and merges nothing that a session is at', 80, fc.asyncProperty(fc.boolean(), fc.array(step, {maxLength: 30, size: 'max'}), async (ownerSkipsApproval, steps) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld({ownerSkipsApproval, dailyLimit: 20})
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    const {id: thread} = await world.write(OWNER, '@Claude show the weekday')
    await world.session()
    await world.openPull()
    const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}}
    let [ids, commits, wordings, signed] = [0, 0, 0, false]
    /** What was handed over, as our own tables have it. `key` has the numbers. */
    const rounds = () => world.rows("SELECT id, sha, key, at FROM claude_repairs WHERE key LIKE 'review %' AND NOT was_lost AND problem IS NULL ORDER BY id") as {id: number; sha: string; key: string; at: number}[]
    /** When the session last did something that ends its work on them. */
    let reactedAt = 0
    let read = new Map<number, string[]>()
    const listen = async (report: object = {}) => {
      const answer = await world.session({seen: Math.max(0, ...read.keys()), ...report})
      if (typeof answer === 'object') for (const {id, refers_to: words} of (answer as {follow_ups: {id: number; refers_to: string[]}[]}).follow_ups) read = new Map(read).set(id, words)
    }
    for (const {act, heard} of steps) {
      vi.setSystemTime(Date.now() + 61_000)
      const before = {merges: world.merges.length, last: rounds().at(-1), sha: world.pull!.head.sha}
      const isAtIt = before.last && before.last.sha === before.sha && Date.now() - before.last.at < 119 * 60_000 && reactedAt < before.last.at
      const look = async () => { if (heard) await world.webhook('pull_request', {pull_request: {number: 12}}) }
      switch (act) {
        case 'find': world.comments.push(finding(++ids, {title: `Finding-${ids}.`, sha: world.pull!.head.sha})); await look(); break
        case 'findLess': world.comments.push(finding(++ids, {title: `Small-${ids}.`, priority: 2})); break
        case 'strangerWrites': world.comments.push({...finding(++ids, {title: `Stranger-${ids}.`}), user: {id: 7, type: 'User', login: 'chatgpt-codex-connector[bot]'}}); break
        case 'push': Object.assign(world.pull!, {head: {...world.pull!.head, sha: `sha-${++commits}`}}); world.checks = 'running'; reactedAt = Date.now(); await look(); break
        case 'reword': world.pull!.body = `## What changed\nWords ${++wordings}\n`; reactedAt = Date.now(); await look(); break
        case 'checksPass': world.checks = 'success'; await look(); break
        case 'checksFail': world.checks = 'failure'; await look(); break
        case 'checksRun': world.checks = 'running'; break
        case 'draft': world.pull!.draft = true; await look(); break
        case 'ready': world.pull!.draft = false; await look(); break
        case 'conflict': world.hasConflict = !world.hasConflict; break
        case 'leave': await listen(); await listen({state: 'leaving'}); reactedAt = Date.now(); break
        case 'speak': await listen({said: {id: `said-${Date.now()}`, text: 'Done.'}}); reactedAt = Date.now(); break
        case 'stop': await world.write(OWNER, 'stop', inThread); reactedAt = Date.now(); break
        case 'writeOwner': await world.write(OWNER, 'and in bold', inThread); break
        case 'sign': signed = await world.sign().catch(() => null) === null || signed; break // a server that doesn’t answer may have done it
        case 'minutes': for (let i = 0; i < 6; i++) await world.nextMinute(); break
        case 'hours': vi.setSystemTime(Date.now() + 121 * 60_000); break
        case 'hourly': await world.checkUp(); break
        case 'startFails': world.starts = [new Response('{}', {status: 429})]; break
        case 'homeserverFails': world.homeserverError = world.homeserverError ? null : 502; break
        case 'githubFails': world.githubError = world.githubError ? null : 502; break
      }
      const told = rounds().flatMap(({key}) => key.split(' ')[2].split(','))
      expect(new Set(told).size, 'each once').toBe(told.length)
      expect(rounds().length, 'two rounds').toBeLessThanOrEqual(2)
      if (world.merges.length > before.merges) {
        if (act !== 'push' && act !== 'reword' && act !== 'minutes') expect(isAtIt, 'merged while the session was at it').toBeFalsy()
        if (told.length) expect(signed, 'merged by itself after the session had read them').toBe(true)
      }
      if (world.pull!.merged_at) break
    }
    const seen = JSON.stringify([[...read.values()], world.briefs])
    expect(seen).not.toMatch(/Small-|Stranger-/)
    expect(world.said.map(({text}) => text).join()).not.toMatch(/Finding-|Small-|Stranger-/)
    expect(world.briefs.every(({request}) => request === '@Claude show the weekday')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
}))

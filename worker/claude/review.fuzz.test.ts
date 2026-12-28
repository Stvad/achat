// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createWorld, finding, OWNER} from './world.testing'

// Findings of an automatic review, and everything that can happen before, meanwhile and after.

const step = fc.record({
  act: fc.constantFrom('find', 'find', 'find', 'findLess', 'strangerWrites', 'push', 'push', 'reword', 'checksPass', 'checksPass', 'checksPass', 'checksPass', 'checksFail', 'checksRun', 'draft', 'ready', 'ready',
    'conflict', 'mainMoves', 'listen', 'listen', 'speak', 'speak', 'speakTooEarly', 'answer', 'answer', 'leave', 'stop', 'ownerWrites', 'sign', 'sign', 'sign', 'minutes', 'minutes', 'hours', 'hourly', 'startFails', 'startUnclear', 'homeserverFails', 'githubFails', 'reviewsFail', 'reviewsFail'),
  /** Whether GitHub's call about it arrives. */
  isCalled: fc.integer({min: 0, max: 3}).map(n => n > 0),
})
const LEFT = 'that nobody has looked into'
/** Or it was known before that. */
const UNREAD = /couldn’t read|that nobody has looked into/
const MINUTE = 60_000

fuzz('merges nothing while a session is at a finding, and else only what the owner signed after it, knowing what’s left', 80, fc.asyncProperty(fc.boolean(), fc.array(step, {maxLength: 40, size: 'max'}), async (ownerSkipsApproval, steps) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld({ownerSkipsApproval, dailyLimit: 20})
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    const {id: thread} = await world.write(OWNER, '@Claude show the weekday')
    await world.session()
    await world.openPull()
    const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}}
    let [ids, commits, wordings, moves, signedAt, isStopped] = [0, 0, 0, 0, 0, false]
    /** The important ones, by their numbers. */
    const important: number[] = []
    // Our own tables say only what was handed over. When a session had it, and what it did then, is noted here.
    const rounds = () => world.rows("SELECT id, sha, key, at, is_start, was_lost FROM claude_repairs WHERE key LIKE 'review %' AND problem IS NULL ORDER BY id") as {id: number; sha: string; key: string; at: number; is_start: number; was_lost: number}[]
    const idsOf = (key: string) => key.split(' ')[2].split(',').map(Number)
    /** The follow-ups that the session has seen, with what each was about, and those that it has confirmed. */
    const [seen, confirmed, briefs] = [new Map<number, string>(), new Set<string>(), [] as unknown[]]
    let answeredAt = 0 // when it last said something, or left, after it had confirmed the latest round
    const isConfirmed = () => {
      const last = rounds().at(-1)
      return !!last && (last.is_start ? confirmed.has(`start ${last.id}`) : confirmed.has(`follow-up ${last.id}`))
    }
    const call = async (report: object = {}) => {
      const last = Math.max(0, ...seen.keys())
      const reply = await world.session({seen: last, ...report})
      if (typeof reply !== 'object') return false
      for (const text of seen.values()) confirmed.add(text)
      const latest = rounds().at(-1)
      if (latest?.is_start) confirmed.add(`start ${latest.id}`)
      const followUps = (reply as {follow_ups: {id: number; refers_to: string[]}[]}).follow_ups
      const events = world.rows('SELECT id, event_id FROM claude_follow_ups') as {id: number; event_id: string}[]
      for (const {id, refers_to: words} of followUps) {
        seen.set(id, `follow-up ${events.find(event => event.id === id)!.event_id.slice('repair-'.length)}`)
        briefs.push(words)
      }
      return true
    }
    /** How it described itself when each round was handed over. */
    const told = new Map<number, number>()
    const isHeld = () => {
      const last = rounds().at(-1)
      return !!last && !last.was_lost && !isStopped && last.sha === world.pull!.head.sha && told.get(last.id) === wordings
        && Date.now() - last.at < 119 * MINUTE && !(isConfirmed() && answeredAt > last.at)
    }
    const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
    const check = (merges: number, wasHeld: boolean, act: string) => {
      if (world.merges.length === merges) return
      expect(wasHeld, `merged at “${act}” while the session was at it`).toBe(false)
      if (world.graphqlFails) expect(signedAt, 'merged by itself, though nobody could read what was found').toBeGreaterThan(0)
      const last = rounds().at(-1)
      if (last) expect(signedAt, 'merged by itself, or on an approval from before').toBeGreaterThan(last.at)
      else if (!ownerSkipsApproval) expect(signedAt).toBeGreaterThan(0)
    }
    for (const {act, isCalled} of steps) {
      vi.setSystemTime(Date.now() + 61_000)
      const merges = world.merges.length
      const wasHeld = isHeld()
      switch (act) {
        case 'find': world.comments.push(finding(++ids, {title: `Finding-${ids}.`, sha: world.pull!.head.sha})); important.push(5_000 + ids); break
        case 'findLess': world.comments.push(finding(++ids, {title: `Small-${ids}.`, priority: 2})); break
        case 'strangerWrites': world.comments.push({...finding(++ids, {title: `Stranger-${ids}.`}), user: {id: 7, type: 'User', login: 'chatgpt-codex-connector[bot]'}}); break
        case 'push': Object.assign(world.pull!, {head: {...world.pull!.head, sha: `sha-${++commits}`}}); world.checks = 'running'; break
        case 'reword': world.pull!.body = `## What changed\nWords ${++wordings}\n`; break
        case 'checksPass': world.checks = 'success'; break
        case 'checksFail': world.checks = 'failure'; break
        case 'checksRun': world.checks = 'running'; break
        case 'draft': world.pull!.draft = true; break
        case 'ready': world.pull!.draft = false; break
        case 'conflict': world.hasConflict = !world.hasConflict; break
        case 'mainMoves': await world.pushToMain(`main-${++moves}`); break
        case 'listen': await call(); break
        // One that was started for a finding has had it from the beginning, and one that has confirmed it has it too, so then it isn't too early.
        case 'speakTooEarly': {
          const hadIt = isConfirmed()
          if (await call({said: {id: `said-${Date.now()}`, text: 'It’s done.'}}) && (hadIt || rounds().at(-1)?.is_start)) answeredAt = Date.now()
          break
        }
        case 'speak': await call(); vi.setSystemTime(Date.now() + 1000); if (await call() && await call({said: {id: `said-${Date.now()}`, text: 'Dealt with.'}})) answeredAt = Date.now(); break
        // To what somebody asked meanwhile. That says nothing about the finding.
        case 'answer': await call(); vi.setSystemTime(Date.now() + 1000); await call(); vi.setSystemTime(Date.now() + 1000); await world.session({seen: Math.max(0, ...seen.keys()), state: 'busy', said: {id: `said-${Date.now()}`, text: 'Both.', midway: true}}); break
        case 'leave': await call(); if (await call() && await call({state: 'leaving'})) answeredAt = Date.now(); break
        case 'stop': await world.write(OWNER, 'stop', inThread); isStopped = world.rows('SELECT stop_at FROM claude_runs WHERE stop_at IS NOT NULL').length > 0; break
        case 'ownerWrites': await world.write(OWNER, 'and in bold', inThread); break
        case 'minutes': for (let i = 0; i < 6; i++) await world.nextMinute(); break
        case 'hours': vi.setSystemTime(Date.now() + 121 * MINUTE); break
        case 'hourly': await world.checkUp(); break
        case 'startFails': world.starts = [new Response('{}', {status: 429})]; break
        case 'startUnclear': world.starts = ['no answer']; break
        case 'homeserverFails': world.homeserverError = world.homeserverError ? null : 502; break
        case 'reviewsFail': world.graphqlFails = !world.graphqlFails; break
        case 'githubFails': world.githubError = world.githubError ? null : 502; break
        case 'sign': {
          const view = (await world.button().show(12))?.view.change
          const problem = await world.sign().catch(() => 'no answer')
          if (problem !== null && world.merges.length === merges) break
          signedAt = Date.now()
          const handed = new Set(rounds().filter(({was_lost: lost}) => !lost).flatMap(({key}) => idsOf(key)))
          if (important.some(id => !handed.has(id))) expect(view?.review, 'signed without knowing what’s left').toMatch(world.graphqlFails ? UNREAD : LEFT)
        }
      }
      if (isCalled && !['listen', 'speak', 'speakTooEarly', 'answer', 'leave', 'stop', 'ownerWrites', 'sign', 'minutes', 'hours', 'hourly', 'mainMoves'].includes(act)) await look()
      for (const {id} of rounds()) if (!told.has(id)) told.set(id, wordings)
      check(merges, wasHeld && isHeld(), act)
      const handed = rounds().filter(({was_lost: lost}) => !lost).flatMap(({key}) => idsOf(key))
      expect(rounds().length, 'not endlessly').toBeLessThanOrEqual(4)
      expect(handed.every(id => important.includes(id)), 'only what’s important').toBe(true)
      if (world.pull!.merged_at) break
    }
    if (!world.pull!.merged_at) {
      // Once everything works again, but maybe not what tells us of findings, the owner has been asked, or it has merged, and what's left is said.
      Object.assign(world, {homeserverError: null, githubError: null, hasConflict: false, checks: 'success', starts: []})
      world.pull!.draft = false
      for (let hour = 0; hour < 8; hour++) {
        vi.setSystemTime(Date.now() + 60 * MINUTE)
        await world.checkUp()
        await world.nextMinute()
        await world.nextMinute()
      }
      const view = (await world.button().show(12))?.view.change
      expect(world.pull!.merged_at !== null || view !== null, 'nobody can approve it').toBe(true)
      const handed = new Set(rounds().filter(({was_lost: lost}) => !lost).flatMap(({key}) => idsOf(key)))
      if (!world.pull!.merged_at && important.some(id => !handed.has(id))) expect(view?.review).toMatch(world.graphqlFails ? UNREAD : LEFT)
    }
    expect(JSON.stringify([briefs, world.briefs])).not.toMatch(/Small-|Stranger-/)
    expect(world.said.map(({text}) => text).join()).not.toMatch(/Finding-|Small-|Stranger-/)
    expect(world.briefs.every(({request}) => request === '@Claude show the weekday')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
}))

// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {fromBase64Url} from '../../merge/bytes'
import {createDevice} from '../../merge/device.testing'
import host from '../../merge/host'
import {readNew} from '../../merge/passkey'
import type {Database, Statement} from '../database'
import worker from '../index'
import {createWorld, MERGED, OWNER, PAGE, type World} from './world.testing'

// The owner signs on the page and closes it, and Cloudflare stops the Worker at any step after that: a request to
// somebody else or to the database, which may still have got through. Then something else happens, and time passes. The
// first look of every minute may be stopped as well.

const PLACE = {origin: new URL(PAGE).origin, host: new URL(PAGE).hostname}
/** Until nothing can go on. */
const settle = () => new Promise(resolve => setImmediate(resolve))

/** Everything after the first `steps` steps hangs for ever. `isDone`: what the next one asked for is done all the same. */
const createStop = (world: World, steps: number, isDone: boolean) => {
  const stopped = Promise.withResolvers<void>()
  let taken = 0
  const step = async <T>(act: () => Promise<T>): Promise<T> => {
    const at = taken++
    if (at < steps) return act()
    if (at === steps && isDone) await act()
    stopped.resolve()
    return new Promise<never>(() => {})
  }
  const wrap = (statement: Statement): Statement => ({
    bind: (...values) => wrap(statement.bind(...values)),
    first: <Row>() => step(() => statement.first<Row>()), all: <Row>() => step(() => statement.all<Row>()), run: () => step(() => statement.run()),
    ...('runNow' in statement && {runNow: statement.runNow}),
  })
  const {DB} = world.env
  const db: Database = {prepare: sql => wrap(DB.prepare(sql)), batch: statements => step(() => DB.batch(statements))}
  return {db, stopped: stopped.promise, fetch: (url: string, init?: RequestInit) => step(() => world.fakeFetch(url, init))}
}

const HAPPENS = ['nothing', 'nothing', 'nothing', 'the page again', 'a no', 'a draft for a while', 'a push', 'main moves', 'main moves over it', 'the device goes', 'merged elsewhere', 'closed'] as const

const goesOn = async ({kind, checks, steps, isDone, happens, passesAfter, stepsLater}: {kind: 'asked for' | 'not asked for'; checks: 'running' | 'success'; steps: number; isDone: boolean; happens: typeof HAPPENS[number]; passesAfter: number; stepsLater: number | null}) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-28')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  try {
    vi.stubGlobal('fetch', world.fakeFetch)
    const isAsked = kind === 'asked for'
    if (isAsked) await world.write(OWNER, '@Claude show the weekday')
    await world.openPull(isAsked ? {} : {head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
    if (checks === 'success' || !isAsked) await world.finishChecks('success')
    const device = await createDevice(PLACE)
    const {passkey} = (await readNew(PLACE, await device.create(new Uint8Array(1))))!
    await world.env.DB.prepare("INSERT INTO merge_passkeys VALUES (?, ?, 'iPhone', 0)").bind(device.id, passkey.key).run()

    const later: Promise<unknown>[] = []
    /** As the browser reaches it, by the small Worker at the page's address. */
    const ask = (path: string, body: object, env: object = {}) => host.fetch(new Request(PAGE + path, {method: 'POST', body: JSON.stringify(body), headers: {origin: PLACE.origin}}),
      {ACHAT: {fetch: request => worker.fetch(request, {...world.env, ...env}, {waitUntil: work => void later.push(work)})}})
    const sign = async () => {
      const {challenge} = await (await ask('open', {pull: 12})).json() as {challenge: string | null}
      return challenge ? {answer: await device.sign(fromBase64Url(challenge)!)} : null
    }
    const signed = (await sign())!

    const stop = createStop(world, steps, isDone)
    vi.stubGlobal('fetch', stop.fetch)
    const answered = ask('act', signed.answer, {DB: stop.db}).then(() => Promise.all(later))
    const wasStopped = await Promise.race([stop.stopped.then(() => true), answered.then(() => false)])
    await settle()
    vi.stubGlobal('fetch', world.fakeFetch)
    const [mergedBefore, noted] = [world.merges.length, world.rows('SELECT ended_at, after_id FROM merge_used WHERE approved IS NOT NULL') as {ended_at: number | null; after_id: string | null}[]]
    const wasKept = world.rows('SELECT pull FROM claude_signed').length > 0
    const thread = isAsked ? '$event-0' : world.rows('SELECT message_id FROM claude_proposals')[0].message_id as string
    vi.setSystemTime(Date.now() + 1000)
    if (happens === 'the page again') {
      const [again, before] = [await sign(), later.length]
      if (again) await ask('act', again.answer)
      await Promise.all(later.slice(before))
    }
    if (happens === 'a no') await world.write(OWNER, 'Wait, not yet', {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
    if (happens === 'a draft for a while' && !mergedBefore) for (const draft of [true, false]) {
      world.pull!.draft = draft
      await world.webhook('pull_request', {pull_request: {number: 12}})
    }
    if (happens === 'a push' && !mergedBefore) world.pull!.head.sha = 'bbb'
    if (happens === 'main moves') world.main += '+'
    if (happens === 'main moves over it' && !mergedBefore) Object.assign(world, {main: 'other', files: [{filename: 'worker/index.ts', additions: 1, deletions: 1}]})
    if (happens === 'the device goes') await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run()
    if (happens === 'merged elsewhere' && !mergedBefore) Object.assign(world.pull!, MERGED)
    if (happens === 'closed' && !mergedBefore) world.pull!.state = 'closed'
    // The same signature once more, as if somebody had kept it.
    const replayed = (await ask('act', signed.answer)).status

    if (stepsLater !== null) {
      const again = createStop(world, stepsLater, isDone)
      vi.setSystemTime(Date.now() + 60_000)
      vi.stubGlobal('fetch', again.fetch)
      await Promise.race([again.stopped, worker.scheduled({cron: '* * * * *'}, {...world.env, DB: again.db}).catch(() => {})]) // reminders lack their key here
      await settle()
      vi.stubGlobal('fetch', world.fakeFetch)
    }
    for (let minute = 0; minute < 12; minute++) {
      if (minute === passesAfter) await world.finishChecks('success')
      await world.nextMinute()
    }
    const merges = world.merges.length
    const told = world.sent.filter(({body, content}) => /didn’t go through|approval no longer counts/.test(body) && JSON.stringify(content['m.mentions']).includes(OWNER)).map(({body}) => body)
    const all = JSON.stringify({noted, wasStopped, wasKept, mergedBefore, said: world.sent.map(({id}) => world.shown(id))}, null, 1)
    const isLeft = noted.length > 0

    expect(merges, all).toBeLessThanOrEqual(1)
    expect(world.merges.every(({sha}) => sha === 'aaa'), all).toBe(true)
    if (isLeft && happens !== 'the device goes') expect(replayed, all).toBe(403)
    // Nothing that was approved is lost without a word, nor said to be lost though it was merged.
    if (isLeft && ['nothing', 'main moves', 'main moves over it', 'a push', 'a no', 'a draft for a while', 'the device goes'].includes(happens) && replayed === 403 && !(happens === 'the device goes' && wasKept)) expect(merges + told.length, all).toBe(1)
    if (merges) expect(told, all).toEqual([])
    // Closing it is said in the thread by itself, and in the message about it if nobody asked for it here.
    if (isLeft && happens === 'closed' && !merges) expect(told.length + world.sent.filter(({body}) => body.includes('won’t go in')).length, all).toBeGreaterThan(0)
    if (happens === 'the page again' && isLeft) expect([merges, told], all).toEqual([1, []])
    if (happens === 'merged elsewhere') expect(told, all).toEqual([])
    if (happens === 'nothing' && isLeft) expect(merges, all).toBe(mergedBefore || wasKept || noted[0].after_id ? 1 : 0)
    // What was approved is no longer what it would do.
    if (['a push', 'main moves over it', 'closed', 'the device goes'].includes(happens)) expect(merges, all).toBe(mergedBefore)
    if (happens === 'a no' && isLeft) expect(merges, all).toBe(mergedBefore)
    if (merges) expect(world.sent.some(({id}) => world.shown(id).includes('The owner approved it with their passkey on iPhone.')), all).toBe(true)
    expect(world.rows('SELECT once FROM merge_used WHERE approved IS NOT NULL AND ended_at IS NULL'), all).toEqual([])
    return {wasStopped, isLeft, merges, told}
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}

fuzz('merges what was approved once or says why not, wherever the Worker was stopped', 40, fc.asyncProperty(fc.record({
  kind: fc.constantFrom('asked for', 'asked for', 'not asked for'), checks: fc.constantFrom('running', 'success'), steps: fc.nat(50), isDone: fc.boolean(), happens: fc.constantFrom(...HAPPENS), passesAfter: fc.nat(8), stepsLater: fc.option(fc.nat(50)),
}), async one => void await goesOn(one)))

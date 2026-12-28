// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createWorld, FRIEND, OWNER, PNG, STRANGER, type World} from './world.testing'

// Messages, calls of the session, and failures of the network, in any order. What the owner writes
// for a session reaches it, or they hear that it didn't. What somebody else writes there reaches it or the next one,
// and does nothing else. What ends a turn is posted if and only if something had reached the session since the last such words, or it asks
// something new. That nothing came of the request is said if and only if its session went silent before such words.

const MINUTE = 60 * 1000
interface Reply {follow_ups: {id: number; text: string; pictures?: number[]}[]; stop: boolean}
const isPicture = (text: string) => /[02468]\.$/.test(text)
const step = fc.record({
  act: fc.constantFrom('write', 'write', 'aside', 'ask', 'call', 'call', 'call', 'answerLost', 'leave', 'leave', 'asks', 'asks', 'says', 'answers', 'answers', 'stop', 'wait', 'hourly', 'hourly', 'homeserverFails', 'pushedAgain'),
  minutes: fc.nat(40), pick: fc.nat(10),
})

fuzz('loses nothing without a word, and does nothing twice', 80, fc.asyncProperty(fc.array(step, {maxLength: 25, size: 'max'}), fc.constantFrom(OWNER, OWNER, FRIEND), fc.nat(10), async (steps, asker, ahead) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world: World = createWorld({dailyLimit: 100})
  vi.stubGlobal('fetch', world.fakeFetch)
  try {
    world.media = new Proxy({}, {has: () => true, get: () => PNG})
    world.invited.set(FRIEND, OWNER)
    world.ahead = {[FRIEND]: ahead * MINUTE}
    const {id: thread} = await world.write(asker, '@Claude show the weekday')
    const got: string[] = []
    const asides: string[] = []
    const isAside = (text: string) => /^\(by somebody else[^)]*\) /.test(text)
    let seen = 0
    let isGone = false // the session, as far as itself knows
    /** The step in which its last words asked something, unless somebody has stopped it since. */
    let question: number | null = null
    let isStopped = false // the latest session
    let isAwaited = true // what ends its turn
    let goesOn = false // after its last words
    const isLost = (text: string) => world.bodies().some(body => body.includes(`“${text}${isPicture(text) ? ' (a picture)' : ''}” didn’t reach`))
    /** Until something that a person wrote after it has reached a session. */
    const isOpen = () => question !== null && got.every(text => Number(/\d+/.exec(text)?.[0]) < question! || isLost(text))
    const call = async (report: object, arrives = true) => {
      const session = world.briefs.length
      const reply = await world.session({seen, ...report}) as Reply | number
      expect(world.briefs).toHaveLength(session)
      if (!arrives || typeof reply === 'number') return
      for (const {id, text: whole, pictures = []} of reply.follow_ups) {
        const [text, ...mentioned] = whole.split('\n')
        expect(mentioned).toEqual(isPicture(text) ? ['(a picture)'] : []) // an old hook leaves out the numbers
        expect(pictures).toHaveLength(isPicture(text) ? 1 : 0)
        for (const picture of pictures) expect((await world.picture(picture)).status).toBe(200)
        expect(id).toBeGreaterThan(seen)
        expect(isLost(text), 'handed over after its sender was told to ask again').toBe(false)
        seen = id
        isAwaited = true
        if (!isAside(text)) got.push(text)
        else expect(asides).toContain(text)
      }
      if (reply.stop) isGone = true
      if ('state' in report && report.state === 'leaving' && !reply.follow_ups.length) isGone = true
    }
    const written: {text: string; wasThere: boolean; before: number}[] = []
    const ids: string[] = []
    let stoppedAt = -1
    const write = async (text: string) => {
      const [briefs, wasOpen] = [world.briefs.length, isOpen()]
      const {id, status} = await world.write(OWNER, text, {...(isPicture(text) && {msgtype: 'm.image', filename: 'a.png', url: `mxc://x/${briefs}`}), 'm.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
      // The homeserver tries until we take it.
      for (let last = status; last !== 200;) last = await world.push(id)
      ids.push(id)
      const hasStarted = world.briefs.length > briefs
      expect(world.briefs.length - briefs).toBeLessThanOrEqual(1)
      if (hasStarted && !text.startsWith('@Claude')) expect(wasOpen, 'started without @Claude, though nothing was asked').toBe(true)
      if (isGone && wasOpen && text !== 'stop') expect(hasStarted, 'an answer to an open question').toBe(true)
      if (hasStarted) [seen, isGone, question, isStopped, isAwaited, goesOn] = [0, false, null, false, true, false] // the new session counts anew
      return briefs
    }
    const isOverdue = () => (world.rows('SELECT overdue_at FROM claude_runs ORDER BY created_at DESC, rowid DESC LIMIT 1') as {overdue_at: number | null}[])[0].overdue_at !== null
    const checkUp = async () => {
      const wasOverdue = isOverdue()
      await world.checkUp()
      if (!isAwaited && !goesOn && !wasOverdue) expect(isOverdue(), 'after its last words').toBe(false)
    }
    for (const [i, {act, minutes, pick}] of steps.entries()) {
      vi.setSystemTime(Date.now() + 1000) // no two at the same moment
      if (act === 'write' || act === 'ask') {
        const text = `${act === 'ask' ? '@Claude ' : ''}message ${i}.`
        const wasThere = (world.rows('SELECT max(created_at, coalesce(heard_at, 0)) AS at FROM claude_runs WHERE ended_at IS NULL AND stop_at IS NULL ORDER BY created_at') as {at: number}[]).some(({at}) => Date.now() - at < (act === 'ask' ? 20 : 180) * MINUTE)
        written.push({text, wasThere, before: await write(text)})
      } else if (act === 'aside') {
        const [briefs, isInvited] = [world.briefs.length, pick % 2 === 0 && asker === OWNER]
        const {id, status} = await world.write(isInvited ? FRIEND : STRANGER, `aside ${i}`, {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
        for (let last = status; last !== 200;) last = await world.push(id)
        ids.push(id)
        asides.push(`(by somebody else${isInvited ? ' who may steer' : ''}) aside ${i}`)
        expect(world.briefs).toHaveLength(briefs)
      } else if (act === 'stop') {
        await write('stop')
        expect(world.rows('SELECT id FROM claude_runs WHERE ended_at IS NULL AND stop_at IS NULL')).toEqual([])
        stoppedAt = written.length
        ;[question, isStopped] = [null, true]
      } else if (act === 'homeserverFails') world.refusesMessages = 1
      else if (act === 'wait') vi.setSystemTime(Date.now() + minutes * MINUTE)
      else if (act === 'hourly') {
        vi.setSystemTime(Date.now() + minutes * MINUTE)
        await checkUp()
      } else if (act === 'pushedAgain') {
        // Our answer to the homeserver got lost.
        const briefs = world.briefs.length
        if (ids.length) await world.push(ids[pick % ids.length])
        expect(world.briefs).toHaveLength(briefs)
      }
      else if (act === 'asks' || act === 'says') {
        const [before, fails] = [world.sent.length, world.refusesMessages > 0]
        const wasAwaited: boolean = isAwaited
        const wasGone = isGone
        isAwaited = false // unless its answer brings something
        if (!isGone) await call({state: 'listening', said: {id: `said-${i}`, text: act === 'asks' ? 'Done.\n\nWhich one?' : 'Which one? The first.', asked: false, goes_on: pick < 3}})
        const isPosted = world.sent.slice(before).some(({body}) => body.startsWith('│ '))
        // A new question is, too. Whether one is open by the database depends on what's on its way.
        if (!wasGone && !fails && !(act === 'asks' && !wasAwaited && question !== null)) expect(isPosted, 'what ends a turn').toBe(wasAwaited || act === 'asks')
        if (isPosted) [question, goesOn] = [act === 'asks' && !isStopped ? i : null, pick < 3]
        else isAwaited ||= wasAwaited
      }
      else if (act === 'answers') {
        // It asks nothing, whatever it says, and closes no question.
        if (!isGone) await call({state: 'busy', said: {id: `said-${i}`, text: 'Which one?', midway: true}})
      }
      else if (!isGone) await call({state: act === 'leave' ? 'leaving' : 'listening'}, act !== 'answerLost')
    }
    // Everybody goes away, and the hourly check comes.
    world.refusesMessages = 0
    vi.setSystemTime(Date.now() + 4 * 60 * MINUTE)
    await checkUp()
    // If our Worker didn't hear in time that the session had it, its sender was told that instead.
    const wasGivenUp = world.rows(`SELECT 1 FROM claude_follow_ups WHERE id = ${seen} AND was_lost`).length > 0
    if ((isAwaited || goesOn) && !isStopped && !wasGivenUp) expect(isOverdue(), 'silent before its last words').toBe(true)
    expect(new Set(got).size).toBe(got.length)
    for (const [i, {text, wasThere}] of written.entries()) {
      const isAsked = world.briefs.some(({request}) => request === text)
      const isTold = isLost(text) || world.bodies().some(body => body.includes('Nobody has read that'))
      if (!(got.includes(text) || isAsked || isTold || i < stoppedAt)) expect([text, wasThere]).toEqual([text, false])
      if (isAsked) expect(got).not.toContain(text)
      if (text.startsWith('@Claude') && !wasThere) expect(isAsked).toBe(true)
    }
    expect(world.bodies().filter(body => body.includes('aside'))).toEqual([])
    await world.write(OWNER, '@Claude and the last', {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
    const {earlier_requests_in_this_thread: earlier} = world.briefs.at(-1) as {earlier_requests_in_this_thread: {said_since: {who: string; text: string}[]}[]}
    expect(earlier.flatMap(({said_since: said}) => said).filter(({text}) => isAside(text)).map(({text}) => text).sort()).toEqual([...asides].sort())
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))

// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, SESSION, type World} from './world.testing'

// A request's pull request that can't go in: its session deals with that, and nobody else has to know.

const MINUTE = 60 * 1000
let world: World
let thread: string
const enter = async (options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
  thread = (await world.write(OWNER, '@Claude show the weekday')).id
  await world.openPull()
}
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)
const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
const conflict = async () => {
  world.pull!.mergeable = false
  await look()
}
const push = async (sha: string, checks: 'success' | 'failure') => {
  Object.assign(world.pull!, {mergeable: true, head: {...world.pull!.head, sha}})
  await world.finishChecks(checks)
}
const news = async () => (await world.session() as {follow_ups: {text: string; from?: string}[]}).follow_ups
const mentions = () => world.sent.filter(({content}) => (content['m.mentions'] as {user_ids?: string[]}).user_ids).map(({body}) => body)
/** What comes after the first answer and the announcement. */
const since = () => world.sent.slice(2)

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await enter()
})
afterEach(() => vi.useRealTimers())

describe('while the session is there', () => {
  it('it hears of a conflict, and the thread gets a quiet line', async () => {
    await Promise.all([conflict(), look()])
    await look()
    expect(await news()).toEqual([expect.objectContaining({from: 'achat', text: expect.stringContaining('newest origin/main')})])
    expect(since()).toEqual([expect.objectContaining({body: expect.stringContaining('brought up to date'), content: expect.objectContaining({msgtype: 'm.notice', 'm.mentions': {}, 'm.relates_to': expect.objectContaining({event_id: thread})})})])
    await world.session({seen: 1})
    expect(world.reactions).toEqual([])
  })

  it('it hears of failed checks, with the link', async () => {
    await world.finishChecks('failure')
    expect(await news()).toEqual([expect.objectContaining({text: expect.stringContaining('https://github.com/checks/1')})])
    expect(world.briefs).toHaveLength(1)
  })

  it('it isn’t told again when main moves on before it has pushed', async () => {
    await conflict()
    await world.session({seen: 1})
    world.main = 'main-1'
    pass(10)
    await world.session({seen: 1})
    await look()
    expect(await world.session({seen: 1})).toMatchObject({follow_ups: []})
    expect(since()).toHaveLength(1)
  })

  it('its next failure is a new one', async () => {
    await world.finishChecks('failure')
    await world.session({seen: 1})
    await push('bbb', 'failure')
    expect(await news()).toHaveLength(1)
  })
})

describe('when the session has ended', () => {
  beforeEach(() => world.session({state: 'leaving'}))

  it('another one goes on with the same request, branch and pull request', async () => {
    const old = world.briefs[0].chat_key
    await Promise.all([conflict(), look()])
    expect(world.briefs).toHaveLength(2)
    expect(world.briefs[1]).toMatchObject({request_id: world.briefs[0].request_id, request: '@Claude show the weekday', go_on: {pull_request: 12, now: expect.stringMatching(/Don’t start over.*newest origin\/main/)}})
    expect(world.last()).toMatchObject({body: expect.stringContaining(SESSION), content: {msgtype: 'm.notice'}})
    expect(world.rows('SELECT id FROM claude_runs')).toHaveLength(1)
    expect(await world.session({key: old})).toBe(401)
    await world.write(OWNER, 'in bold too', {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
    expect(await news()).toEqual([{id: 1, text: 'in bold too', refers_to: []}])
  })

  it('that one knows what the request referred to, and what was said since', async () => {
    const id = world.put(FRIEND, {msgtype: 'm.text', body: 'years would be nice'})
    await world.write(OWNER, '@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    await world.session({said: {id: 'one', text: 'Short names it is.'}})
    await world.session({state: 'leaving'})
    await world.openPull({number: 13, mergeable: false})
    expect(world.briefs.at(-1)).toMatchObject({request: '@Claude do that', refers_to: ['years would be nice'], go_on: {said_since: [{who: 'session', text: 'Short names it is.'}]}})
  })

  it('it lasts as long as a first one, however old the request is', async () => {
    pass(5 * 24 * 60)
    await conflict()
    expect(await world.session()).toEqual({follow_ups: [], stop: false})
  })

  it('that uses up none of the owner’s requests, but there’s a limit of its own', async () => {
    await enter({dailyLimit: 1})
    await world.session({state: 'leaving'})
    await conflict()
    await world.session({state: 'leaving'})
    world.main = 'main-1'
    await look()
    expect(world.briefs).toHaveLength(2)
    pass(25 * 60)
    await look()
    expect(world.briefs).toHaveLength(3)
    expect(mentions().filter(body => body.includes('can’t go in'))).toEqual([])
  })

  it('it’s tried again when Anthropic refuses, and in the end the owner hears of it', async () => {
    world.starts = Array.from({length: 5}, () => new Response('{}', {status: 429}))
    await conflict()
    for (let hour = 0; hour < 5; hour++) {
      pass(60)
      await world.checkUp()
    }
    expect(world.starts).toHaveLength(2)
    expect(mentions().filter(body => body.includes('can’t go in'))).toEqual([expect.stringContaining('3 times')])
  })
})

it('goes to another session when the first went silent before hearing of it', async () => {
  await conflict()
  pass(30)
  await world.checkUp()
  await world.checkUp()
  expect(world.briefs).toHaveLength(2)
  expect(world.bodies().join()).not.toContain('didn’t reach')
})

it('is noticed when main has moved and a deploy is over', async () => {
  world.pull!.mergeable = false
  await world.finishDeploy('success')
  expect(await news()).toHaveLength(1)
})

describe('giving up', () => {
  const fail = async (times: number, from = 0) => {
    for (let i = from; i < from + times; i++) {
      await push(`sha-${i}`, 'failure')
      pass(5)
      await world.session({seen: 99})
    }
  }
  const given = () => mentions().filter(body => body.includes('can’t go in'))

  it('comes after three tries, and is said once', async () => {
    await fail(3)
    expect(given()).toEqual([])
    await fail(3, 3)
    expect(given()).toEqual([expect.stringMatching(/checks failed\. I had it looked into 3 times[^]*claude\.ai[^]*│ Show the weekday/)])
    expect(since().filter(({body}) => body.includes('looked into.'))).toHaveLength(3)
  })

  it('comes also when nothing happens for three hours', async () => {
    await conflict()
    for (let i = 0; i < 3; i++) {
      pass(65)
      await world.session({seen: 1})
      await look()
    }
    expect(given()).toHaveLength(1)
  })

  it('is forgotten once it passes', async () => {
    await fail(4)
    await push('good', 'success')
    expect(world.last().body).toContain('Ready')
    await fail(4, 10)
    expect(given()).toHaveLength(2)
  })
})

it('leaves it alone when somebody said “stop”', async () => {
  await world.write(OWNER, 'stop', {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
  const said = world.sent.length
  await conflict()
  expect([world.sent.length, world.briefs.length]).toEqual([said, 1])
})

it('changes nothing about who has to approve', async () => {
  await enter({ownerSkipsApproval: true})
  pass(1)
  await conflict()
  await push('bbb', 'success') // before the session said that it has it
  expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
})

it('starts on a ✅ that comes too late, too', async () => {
  await world.finishChecks('success')
  const {id} = world.last()
  world.pull!.mergeable = false
  await world.react(OWNER, id)
  expect(world.merges).toEqual([])
  expect(await news()).toHaveLength(1)
})

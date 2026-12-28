// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, type World} from './world.testing'

// What the first message of a thread shows about its newest change.

let world: World
let thread: string
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
const inThread = () => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  world.invited.set(FRIEND, OWNER)
  thread = (await world.write(OWNER, '@Claude show the weekday')).id
})
afterEach(() => vi.useRealTimers())

const merge = async (number = 12) => {
  Object.assign(world, {files: [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}], checks: 'running'})
  await world.openPull({number})
  await world.finishChecks('success')
  expect(await world.sign()).toBeNull()
  pass(1)
}
const goLive = async () => {
  Object.assign(world, {live: 'f'.repeat(40), contained: ['merge-commit']})
  await world.finishDeploy('success')
}
/** What's live by then has all changes but this one. */
const goLiveWithout = async (number: number) => {
  world.rows(`UPDATE claude_proposals SET merged_sha = 'newer' WHERE number = ${number} RETURNING number`)
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.includes('compare/newer') ? new Response('{}', {status: 404}) : world.fakeFetch(url, init)))
  await goLive()
}
const wait = () => Object.assign(world, {live: '', contained: []})

it('is merged and then live, and only the second notifies', async () => {
  await merge()
  expect(world.marks(thread)).toBe('🔀')
  await goLive()
  expect(world.marks(thread)).toBe('🔀🚀')
  expect(world.rung).toEqual([{key: '🔀', whose: undefined}, {key: '🚀', whose: OWNER}])
  expect(world.bodies().filter(body => /^(Merged|It’s)/.test(body))).toEqual(['Merged: #12, which the owner approved with their passkey on iPhone.'])
})

it('begins anew with a later change, whose life begins with its merge', async () => {
  await merge()
  await goLive()
  wait()
  await world.session({state: 'leaving'})
  await world.write(OWNER, '@Claude in bold', inThread())
  await merge(13)
  expect(world.marks(thread)).toBe('🔀')
  await goLive()
  expect(world.marks(thread)).toBe('🔀🚀')
  expect(world.rung.map(({key}) => key).join('')).toBe('🔀🚀🔀🚀')
})

it('isn’t live because an earlier change is', async () => {
  await merge()
  await world.session({state: 'leaving'})
  await world.write(OWNER, '@Claude in bold', inThread())
  await merge(13)
  await goLiveWithout(13)
  expect(world.marks(thread)).toBe('🔀')
  expect(world.rows('SELECT number FROM claude_proposals WHERE live_at IS NOT NULL')).toEqual([{number: 12}])
})

it('notifies whoever asked for the change, also in somebody else’s thread', async () => {
  thread = (await world.write(FRIEND, '@Claude show the month')).id
  await world.session({state: 'leaving'})
  await merge()
  await goLive()
  expect(world.rung.at(-1)).toEqual({key: '🚀', whose: FRIEND})
  wait()
  await world.write(OWNER, '@Claude in bold', inThread())
  await merge(13)
  await goLive()
  expect(world.rung.at(-1)).toEqual({key: '🚀', whose: OWNER})
})

it('is said in words to whoever asked for a change that somebody else’s has followed before it was live', async () => {
  thread = (await world.write(FRIEND, '@Claude show the month')).id
  await merge()
  await world.session({state: 'leaving'})
  await world.write(OWNER, '@Claude in bold', inThread())
  await merge(13)
  await goLive()
  expect(world.rung.filter(({key}) => key === '🚀')).toEqual([{key: '🚀', whose: OWNER}])
  expect(world.last()).toMatchObject({body: 'It’s live.', content: {'m.mentions': {user_ids: [FRIEND]}}})
})

describe('under a message about a pull request that started elsewhere', () => {
  let request: string
  beforeEach(async () => {
    await world.session({state: 'leaving'})
    await world.openPull({number: 11, head: {ref: 'claude/elsewhere', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
    await world.finishChecks('success')
    thread = world.last().id
  })
  const ask = async () => { request = (await world.write(OWNER, '@Claude in bold', inThread())).id }

  it('is on the request, so that the first message says nothing about what isn’t merged', async () => {
    await ask()
    await merge()
    await goLive()
    expect([world.marks(thread), world.marks(request)]).toEqual(['', '🔀🚀'])
  })

  it('is about each of two requests', async () => {
    await ask()
    const first = request
    await merge()
    await world.session({state: 'leaving'})
    await ask()
    await merge(13)
    await goLive()
    expect([world.marks(first), world.marks(request)]).toEqual(['🔀🚀', '🔀🚀'])
  })

  it('isn’t live because the other one is', async () => {
    await world.sign()
    pass(1)
    await ask()
    await merge()
    await goLiveWithout(12)
    expect([world.marks(thread), world.marks(request)]).toEqual(['🔀🚀', '🔀'])
  })
})

it('stays about the newest change if an earlier one goes live at the moment of its merge', async () => {
  await merge()
  await world.session({state: 'leaving'})
  await world.write(OWNER, '@Claude in bold', inThread())
  let isFirst = true
  const fetch = async (url: string, init?: RequestInit) => {
    const response = await world.fakeFetch(url, init)
    if (isFirst && init?.method === 'PUT' && url.includes('m.reaction')) {
      isFirst = false
      await goLiveWithout(13)
      vi.stubGlobal('fetch', fetch)
    }
    return response
  }
  vi.stubGlobal('fetch', fetch)
  await merge(13)
  expect(isFirst).toBe(false)
  expect(world.marks(thread)).toBe('🔀')
})

it('keeps nobody from hearing that the deploy had a problem', async () => {
  await merge()
  world.refusesReactions = true
  Object.assign(world, {live: 'f'.repeat(40), contained: ['merge-commit']})
  await world.finishDeploy('failure')
  expect(world.last().body).toMatch(/^It’s live, but the last deploy reported a problem/)
})

it('leaves the reactions of others, and Claude’s to say that it has read something', async () => {
  world.put(FRIEND, {'m.relates_to': {rel_type: 'm.annotation', event_id: thread, key: '🚀'}, 'dev.achat.pull': 1}, 'm.reaction')
  world.put('@claude:x', {'m.relates_to': {rel_type: 'm.annotation', event_id: thread, key: '👀'}}, 'm.reaction')
  await merge()
  await goLive()
  const there = [...world.events.values()].filter(({type, content}) => type === 'm.reaction' && 'm.relates_to' in content)
  expect(there.map(({content}) => (content['m.relates_to'] as {key: string}).key)).toEqual(['🚀', '👀', '🔀', '🚀'])
})

it('is said in words if the first message was deleted', async () => {
  await merge()
  world.events.get(thread)!.content = {}
  await goLive()
  expect(world.last()).toMatchObject({body: 'It’s live.', content: {'m.mentions': {user_ids: [OWNER]}}})
})

it('keeps nothing from being merged, nor the owner from hearing of their passkey', async () => {
  world.refusesReactions = true
  await merge()
  expect(world.last()).toMatchObject({body: expect.stringContaining('their passkey on iPhone'), content: {'m.mentions': {user_ids: [OWNER]}}})
  expect(world.rows('SELECT state FROM claude_proposals')).toEqual([{state: 'merged'}])
})

it('is found among many reactions of others', async () => {
  await merge()
  await goLive()
  for (let count = 0; count < 250; count++) world.put(FRIEND, {'m.relates_to': {rel_type: 'm.annotation', event_id: thread, key: String(count)}}, 'm.reaction')
  wait()
  await world.session({state: 'leaving'})
  await world.write(OWNER, '@Claude in bold', inThread())
  await merge(13)
  expect(world.marks(thread)).toBe('🔀')
  expect(world.rung.map(({key}) => key).join('')).toBe('🔀🚀🔀')
})

it('is put there once, also when that’s repeated a day later', async () => {
  await merge()
  world.rows("UPDATE claude_proposals SET live_at = NULL RETURNING number")
  await goLive()
  world.rows("UPDATE claude_proposals SET live_at = NULL RETURNING number")
  pass(25 * 60)
  await world.checkUp()
  expect(world.rows('SELECT live_at IS NOT NULL AS live FROM claude_proposals')).toEqual([{live: 1}])
  expect(world.rung).toHaveLength(2)
})

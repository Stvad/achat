// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, MERGED, OWNER, type World} from './world.testing'

// Pull requests that nobody asked for in the chat, such as from a session started elsewhere.

let world: World
const enter = (options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  enter()
})
afterEach(() => vi.useRealTimers())

const OTHER = {head: {ref: 'claude/share-location', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
const open = (over: object = {}) => world.openPull({...OTHER, ...over})
const push = async (sha: string) => {
  world.pull!.head.sha = sha
  world.checks = 'running'
  await world.webhook('pull_request', {pull_request: {number: 12}})
}
const inRoom = () => world.sent.filter(({content}) => !('m.relates_to' in content))

describe('a pull request that didn’t start in the chat', () => {
  it('is posted once it’s ready, for an admin’s ✅', async () => {
    await open()
    expect(world.sent).toEqual([])
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
    const {body, content} = world.last()
    expect(body).toMatch(/^Ready, and the checks passed\. It waits for an admin to put a ✅ on this message, because it didn’t start with a request here/)
    expect(body).toMatch(/1 file, \+3 −1 lines\.\nhttps:\/\/github\.com\/Stvad\/achat\/pull\/12\n[^]*│ Show the weekday[^]*│ Dates show the weekday\.[^]*│ Not tested: A real iPhone/)
    expect(content).not.toHaveProperty('m.relates_to')
    expect(content['m.mentions']).toEqual({user_ids: [ADMIN, OWNER]})
  })

  it.each([OWNER, ADMIN])('merges on the ✅ of %s, and says so and when it’s live in a thread there', async person => {
    await open()
    await world.finishChecks('success')
    const {id} = world.last()
    await world.react(person, id)
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(world.last()).toMatchObject({body: expect.stringContaining('Merged'), content: {'m.relates_to': {rel_type: 'm.thread', event_id: id}}})
    world.live = 'a'.repeat(40)
    world.contained = ['merge-commit']
    await world.finishDeploy('success')
    expect(world.last()).toMatchObject({body: expect.stringContaining('It’s live'), content: {'m.relates_to': {event_id: id}, 'm.mentions': {user_ids: [OWNER]}}})
  })

  it('never merges by itself, nor for a friend', async () => {
    enter({ownerSkipsApproval: true})
    await open()
    await world.finishChecks('success')
    await world.checkUp()
    await world.react(FRIEND, world.sent[0].id)
    expect(world.merges).toEqual([])
  })

  it.each([
    ['is a fork’s', {head: {...OTHER.head, repo: {full_name: 'stranger/achat'}}}], ['is somebody else’s', {user: {login: 'stranger'}}],
    ['goes elsewhere', {base: {ref: 'other'}}], ['is a draft', {draft: true}], ['is a draft with conflicts', {draft: true, mergeable: false}], ['was closed before', {state: 'closed'}], ['was merged before', MERGED],
  ])('doesn’t show up when it %s', async (_, over) => {
    await open(over)
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toEqual([])
    expect(world.rows('SELECT number FROM claude_proposals')).toEqual('draft' in over ? [{number: 12}] : [])
  })

  it('is said to be closed or merged by the hourly check if GitHub’s call never came', async () => {
    await open()
    await world.finishChecks('success')
    Object.assign(world.pull!, MERGED)
    await world.checkUp()
    expect(world.last().body).toContain('Merged')
  })

  it('says when a session with somebody else’s words could have written to it', async () => {
    const id = world.put(FRIEND, {msgtype: 'm.text', body: 'weekdays!'})
    await world.write(OWNER, '@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    await open()
    await world.finishChecks('success')
    expect(world.last().body).toContain('another request with somebody else’s words')
  })

  it('is found by the hourly check if GitHub’s calls never came', async () => {
    await open()
    world.checks = 'success'
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
  })

  it('takes the words before the first heading if the description has none for what changed, and says where its session is', async () => {
    await open({body: 'Dates show the weekday.\n\nhttps://claude.ai/code/session_01Ab\n\n## How\nMagic.'})
    await world.finishChecks('failure')
    expect(world.last().body).toContain('Open the session (https://claude.ai/code/session_01Ab) and ask for a fix')
    expect(world.last().body).toContain('│ Dates show the weekday.')
    expect(world.last().body).not.toContain('Magic')
  })
})

describe('after a new push', () => {
  beforeEach(async () => {
    await open()
    await world.finishChecks('success')
  })

  it('the old message says that it no longer counts, and the new result is a new message', async () => {
    const [{id: first}] = world.sent
    await push('bbb')
    expect(world.sent).toHaveLength(1)
    expect(world.shown(first)).toMatch(/no longer counts/)
    await world.react(OWNER, first)
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(inRoom()).toHaveLength(2)
    expect(world.shown(first)).toMatch(/newer/)
    await world.react(OWNER, first)
    expect(world.merges).toEqual([])
    await world.react(OWNER, world.last().id)
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('a ✅ from before doesn’t count for what came later, whoever digs it up', async () => {
    const [{id: first}] = world.sent
    world.checks = 'running'
    const {id: tick} = await world.react(OWNER, first)
    expect(world.merges).toEqual([])
    await push('bbb')
    await world.finishChecks('success')
    await world.push(tick)
    expect(world.merges).toEqual([])
  })

  it('a ✅ doesn’t count for what was pushed, though GitHub never told us', async () => {
    world.pull!.head.sha = 'bbb'
    await world.react(OWNER, world.sent[0].id)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('has changed since')
  })

  it('failing is said in the message that’s there, without another', async () => {
    const [{id}] = world.sent
    for (const sha of ['bbb', 'ccc']) {
      await push(sha)
      await world.finishChecks('failure')
    }
    expect(world.sent).toHaveLength(1)
    expect(world.shown(id)).toMatch(/^This can’t go in: its checks failed\. Whoever made it/)
    await push('ddd')
    await world.finishChecks('success')
    expect(inRoom()).toHaveLength(2)
  })

  it('nothing new is said when only the checks run again', async () => {
    const [{id}] = world.sent
    world.checks = 'running'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await world.finishChecks('success')
    expect(world.sent).toHaveLength(1)
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('a draft can’t be merged, and is posted again when it’s ready, with the same commit too', async () => {
    const [{id}] = world.sent
    world.pull!.draft = true
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toMatch(/no longer counts/)
    world.pull!.draft = false
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(2)
    await world.react(OWNER, world.last().id)
    expect(world.merges).toHaveLength(1)
  })

  it('closing it is said in the message, and opening it again posts it anew', async () => {
    const [{id}] = world.sent
    world.pull!.state = 'closed'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect([world.sent.length, world.shown(id)]).toEqual([1, expect.stringContaining('closed without merging')])
    world.pull!.state = 'open'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(2)
  })
})

it('says that a ✅ can’t merge a change to the checks, and tells the owner, who can', async () => {
  world.files = [{filename: 'eslint.config.js', additions: 1, deletions: 0}]
  await open()
  await world.finishChecks('success')
  expect(world.last()).toMatchObject({body: expect.stringContaining('owner’s computer'), content: {'m.mentions': {user_ids: [OWNER]}}})
  await world.react(OWNER, world.last().id)
  expect(world.merges).toEqual([])
  Object.assign(world.pull!, MERGED)
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.last().body).toContain('Merged')
})

it('says once that it doesn’t fit, without notifying anyone', async () => {
  await open({mergeable: false})
  await world.checkUp()
  expect(world.sent).toHaveLength(1)
  expect(world.last()).toMatchObject({body: expect.stringContaining('doesn’t fit'), content: {'m.mentions': {}}})
})

it('has a request in its thread wait for a ✅, because the pull request’s words aren’t the asker’s', async () => {
  enter({ownerSkipsApproval: true})
  await open()
  await world.finishChecks('success')
  const {id} = world.last()
  await world.write(OWNER, '@Claude make it bold', {'m.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}})
  expect(world.briefs[0].refers_to).toEqual([expect.stringContaining('Dates show the weekday')])
  await world.openPull({number: 13})
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
  expect(world.last().body).toContain('somebody else’s words')
})

it('looks at a few each hour, and at all of them in time', async () => {
  const others = Array.from({length: 7}, (_, i) => ({number: 20 + i}))
  await open()
  world.checks = 'success'
  const looked = vi.fn()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const [, number] = /\/pulls\/(\d+)$/.exec(url) ?? []
    if (number) looked(Number(number))
    return world.fakeFetch(url, init)
  })
  world.strangers = others.map(other => ({...world.pull, ...other}))
  world.others = world.strangers
  await world.checkUp()
  expect(looked).toHaveBeenCalledTimes(5)
  for (let hour = 0; hour < 2; hour++) {
    vi.setSystemTime(Date.now() + 60 * 60 * 1000)
    await world.checkUp()
  }
  expect(new Set(looked.mock.calls.flat()).size).toBe(8)
})

it('posts a request’s own pull request only in the request’s thread', async () => {
  await world.write(OWNER, '@Claude show the weekday')
  await world.openPull()
  await world.finishChecks('success')
  await world.checkUp()
  expect(inRoom()).toEqual([])
})

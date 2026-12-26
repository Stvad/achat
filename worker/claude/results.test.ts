// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {RESULT} from './results'
import {ADMIN, CLAUDE, createWorld, FRIEND, MERGED, OWNER, ROOM, type World} from './world.testing'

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
    expect(body).toMatch(/^The pull request is ready for review\. It says:\n│ Show the weekday\n[^]*│ Dates show the weekday\.\n[^]*│ Not tested: A real iPhone/)
    expect(body).toMatch(/\n\n1 file, \+3 −1 lines\.\nhttps:\/\/github\.com\/Stvad\/achat\/pull\/12\n\nThe checks passed\. It waits for an admin to put a ✅ on this message, because it didn’t start with a request here[^\n]*$/)
    expect(content).not.toHaveProperty('m.relates_to')
    expect(content['m.mentions']).toEqual({user_ids: [ADMIN, OWNER]})
  })

  it('formats what the pull request says, and passes its own words on as they were when somebody answers', async () => {
    await open({body: '## What changed\nTwo things:\n- **dates**\n- [times](https://a.example/x)\n\n## Not tested\n- A real iPhone\n- The rest\n'})
    await world.finishChecks('success')
    const {id, body, content} = world.last()
    expect(content.formatted_body).toMatch(/^<p>The pull request is ready for review\. It says:<\/p><blockquote><p>Show the weekday<\/p>[^]*<\/blockquote><p>1 file[^]*pull\/12<\/a><\/p><p>The checks passed\./)
    expect(content.formatted_body).toContain('<ul><li><strong>dates</strong></li><li>times (<a href="https://a.example/x">https://a.example/x</a>)</li></ul>')
    expect(content.formatted_body).toContain('Not tested:<ul><li>A real iPhone</li><li>The rest</li></ul></blockquote>')
    await world.write(OWNER, '@Claude only the first', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    expect(world.briefs.at(-1)!.refers_to).toContain(body)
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
    await world.finishChecks('success')
    const {id, body} = world.last()
    expect(body).toContain('│ Dates show the weekday.')
    expect(body).not.toContain('Magic')
    await push('bbb')
    await world.finishChecks('failure')
    expect(world.shown(id)).toContain('Open the session (https://claude.ai/code/session_01Ab) and ask for a fix')
  })
})

describe('after a new push', () => {
  const WORDS = '│ Show the weekday\n│ \n│ Dates show the weekday.\n│ \n│ Not tested: A real iPhone.'
  const LINK = 'https://github.com/Stvad/achat/pull/12'
  beforeEach(async () => {
    await open()
    await world.finishChecks('success')
  })

  it('the old message says that it isn’t ready, and the new result is a new message', async () => {
    const [{id: first}] = world.sent
    await push('bbb')
    expect(world.sent).toHaveLength(1)
    expect(world.shown(first)).toBe(`Not ready for review right now: the pull request has changed. I’ll post it again when it’s ready.\n${WORDS}\n\n${LINK}`)
    await world.react(OWNER, first)
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    const [, {id: second}] = inRoom()
    expect(world.shown(first)).toBe(`There’s a newer result for this one, linked below.\n${WORDS}\n\nhttps://matrix.to/#/${ROOM}/${second}\n\n${LINK}`)
    await world.react(OWNER, first)
    expect(world.merges).toEqual([])
    await world.react(OWNER, second)
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('the old message goes on saying what it was about, not what the pull request says now', async () => {
    await open({number: 13, title: 'Show $& weekdays'})
    await world.finishChecks('success')
    const {id} = world.last()
    world.pull!.title = 'Delete drafts'
    world.pull!.head.sha = 'bbb'
    world.checks = 'running'
    await world.webhook('pull_request', {pull_request: {number: 13}})
    expect(world.shown(id)).toMatch(/^Not ready[^]*│ Show \$& weekdays/)
    await world.finishChecks('success')
    expect(world.shown(id)).toMatch(/^There’s a newer[^]*│ Show \$& weekdays/)
    expect(world.shown(id)).not.toContain('drafts')
  })

  it('the message says when it was merged elsewhere before there was a new result', async () => {
    const [{id}] = world.sent
    await push('bbb')
    Object.assign(world.pull!, MERGED)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toBe(`It’s merged.\n${WORDS}\n\n${LINK}`)
  })

  it('the message says so if it goes somewhere else now', async () => {
    const [{id}] = world.sent
    world.pull!.base.ref = 'other'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toMatch(/^Not ready for review right now: the pull request no longer goes into the main branch\./)
  })

  it('a message from before there was anything quoted in it gets the title', async () => {
    const [{id}] = world.sent
    world.events.get(id)!.content.body = 'This no longer counts.'
    await push('bbb')
    expect(world.shown(id)).toMatch(/^Not ready[^\n]*\n│ Show the weekday\n\nhttps/)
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

  it('a ✅ doesn’t count for a description that has changed since', async () => {
    const [{id}] = world.sent
    world.pull!.body = '## What changed\nIt deletes drafts. Don’t merge it yet.'
    await world.react(OWNER, id)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('It deletes drafts')
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(2)
    await world.react(OWNER, world.last().id)
    expect(world.merges).toHaveLength(1)
  })

  it('failing is said in the message that’s there, without another', async () => {
    const [{id}] = world.sent
    for (const sha of ['bbb', 'ccc']) {
      await push(sha)
      await world.finishChecks('failure')
    }
    expect(world.sent).toHaveLength(1)
    expect(world.shown(id)).toMatch(/^The pull request can’t go in: its checks failed\.\n│ Show the weekday\n[^]*│ Dates show the weekday\.\n[^]*\n\nWhoever made it has to fix it\.\n\nhttps/)
    await push('ddd')
    await world.finishChecks('success')
    expect(inRoom()).toHaveLength(2)
  })

  it('a slow look doesn’t undo what a later one posted', async () => {
    world.pull!.head.sha = 'bbb'
    world.checks = 'running'
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (isFirst && String(init?.body).includes('Not ready for review right now')) {
        isFirst = false
        await world.finishChecks('success')
      }
      return response
    })
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await world.webhook('pull_request', {pull_request: {number: 12}})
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
    expect(world.shown(id)).toMatch(/^Not ready for review right now: the pull request is a draft again\./)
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
    expect([world.sent.length, world.shown(id)]).toEqual([1, expect.stringMatching(/closed without merging[^]*\n│ Dates show the weekday/)])
    world.pull!.state = 'open'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(2)
  })
})

it('asks only the owner about a change to the checks', async () => {
  world.files = [{filename: 'eslint.config.js', additions: 1, deletions: 0}]
  await open()
  await world.finishChecks('success')
  expect(world.last()).toMatchObject({body: expect.stringContaining('waits for the owner'), content: {'m.mentions': {user_ids: [OWNER]}}})
  await world.react(ADMIN, world.last().id)
  expect(world.merges).toEqual([])
})

it('says that a ✅ can’t merge a change to the lockfile, and tells the owner, who can', async () => {
  world.files = [{filename: 'pnpm-lock.yaml', additions: 1, deletions: 0}]
  await open()
  await world.finishChecks('success')
  // From a version that had other rules.
  const older = world.put(CLAUDE, {msgtype: 'm.text', body: 'Ready', [RESULT]: {...world.last().content[RESULT] as object, outcome: 'passed'}})
  await world.react(OWNER, older)
  expect(world.merges).toEqual([])
  expect(world.last().body).toContain('can no longer merge')
  world.sent.pop()
  expect(world.last()).toMatchObject({body: expect.stringContaining('owner’s computer'), content: {'m.mentions': {user_ids: [OWNER]}}})
  await world.react(OWNER, world.last().id)
  expect(world.merges).toEqual([])
  Object.assign(world.pull!, MERGED)
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.last().body).toContain('Merged')
})

it.each([['doesn’t fit', {mergeable: false}, 'running'], ['has failed checks', {}, 'failure']] as const)('says nothing when it %s from the start: nobody here can do anything about that', async (_, over, checks) => {
  world.checks = checks
  await open(over)
  await world.checkUp()
  expect([world.sent, world.briefs]).toEqual([[], []])
  await push('bbb')
  world.pull!.mergeable = true
  await world.finishChecks('success')
  expect(world.last().body).toContain('is ready for review')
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

describe('when GitHub isn’t ready', () => {
  it('a result that couldn’t be had comes a minute later, not with the hourly check', async () => {
    await open()
    world.failedMerges = 2
    await world.finishChecks('success')
    expect(world.sent).toEqual([])
    await world.nextMinute()
    expect(world.sent).toEqual([])
    for (let minute = 0; minute < 2; minute++) await world.nextMinute()
    expect(world.last().body).toContain('is ready for review')
    expect(world.rows('SELECT look_at, look_tries FROM claude_proposals')).toEqual([{look_at: null, look_tries: 0}])
    const looks = vi.spyOn(world, 'fakeFetch')
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.nextMinute()
    expect(looks).not.toHaveBeenCalled()
  })

  it('it’s asked less and less often, and then only hourly', async () => {
    await open()
    world.checks = 'success'
    world.failedMerges = 1000
    let looks = 0
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (/\/pulls\/12$/.test(url)) looks++
      return world.fakeFetch(url, init)
    })
    await world.pushToMain('main-1')
    for (let minute = 0; minute < 180; minute++) await world.nextMinute()
    expect(looks).toBe(7)
  })

  it('a push to main has all open ones looked at, two each minute', async () => {
    const looked = new Set<string>()
    for (const number of [12, 13, 14, 15, 16]) await open({number})
    world.others = [12, 13, 14, 15].map(number => ({...world.pull, number}))
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const [, number] = /\/pulls\/(\d+)$/.exec(url) ?? []
      if (number) looked.add(number)
      return world.fakeFetch(url, init)
    })
    await world.pushToMain('main-1')
    const counts = []
    for (let minute = 0; minute < 3; minute++) {
      await world.nextMinute()
      counts.push(looked.size)
    }
    expect(counts).toEqual([2, 4, 5])
  })
})

describe('when something fails in between', () => {
  /** Fails the first write to the database that matches. */
  const breakWrite = (pattern: RegExp) => {
    const {prepare, batch} = world.env.DB
    let isBroken = false
    world.env.DB = {batch, prepare: sql => {
      if (isBroken || !pattern.test(sql)) return prepare(sql)
      isBroken = true
      throw new Error('The database is away')
    }}
  }

  it('says in the right place what became of it, though we couldn’t note that we posted it', async () => {
    await open()
    breakWrite(/SET message_id/)
    await world.finishChecks('success')
    const {id} = world.last()
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
    expect(world.last()).toMatchObject({body: expect.stringContaining('Merged'), content: {'m.relates_to': {event_id: id}}})
  })

  it('posts a result once, though we couldn’t note it', async () => {
    await open()
    breakWrite(/SET message_id/)
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
  })

  it('merges a request’s pull request on a ✅, whatever failed when we first heard of it', async () => {
    await world.write(OWNER, '@Claude show the weekday')
    for (const pattern of [/INTO claude_proposals/, /UPDATE claude_proposals/, /UPDATE claude_runs/]) {
      breakWrite(pattern)
      await world.openPull()
    }
    await world.finishChecks('success')
    await world.react(OWNER, world.last().id)
    expect(world.merges).toHaveLength(1)
  })

  it('merges on a ✅ also what we have no note of, such as from the version before this one', async () => {
    await open()
    await world.finishChecks('success')
    world.rows('DELETE FROM claude_proposals RETURNING number')
    await world.react(OWNER, world.last().id)
    expect(world.merges).toHaveLength(1)
    expect(world.last().body).toContain('Merged')
  })

  it('has a request wait for a ✅ that quotes an outdated result, though that couldn’t be replaced', async () => {
    enter({ownerSkipsApproval: true})
    await open()
    await world.finishChecks('success')
    const {id} = world.last()
    world.pull!.head.sha = 'bbb'
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes('m.replace') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(2)
    await world.write(OWNER, '@Claude make it bold', {'m.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}})
    await world.openPull({number: 13})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })
})

it('doesn’t say that no pull request came when it saw one that it couldn’t look at', async () => {
  await world.write(OWNER, '@Claude show the weekday')
  const said = world.sent.length
  await world.openPull()
  world.rows('DELETE FROM claude_proposals RETURNING number')
  vi.setSystemTime(Date.now() + 4 * 60 * 60 * 1000)
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (/\/pulls\/12$/.test(url) ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
  await world.checkUp()
  expect(world.bodies().slice(said).join()).not.toContain('No pull request')
})

describe('a request with several pull requests', () => {
  beforeEach(async () => {
    enter({ownerSkipsApproval: true})
    await world.write(OWNER, '@Claude show the weekday')
    for (const number of [12, 13, 14, 15]) await world.openPull({number})
    world.others = [12, 13, 14].map(number => ({...world.pull, number}))
  })

  it('hears only of the latest', async () => {
    const said = world.sent.length
    world.checks = 'success'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect([world.sent.length, world.merges]).toEqual([said, []])
  })

  it.each([['', () => {}], [', also if we have no note of the old ones', () => void world.rows('DELETE FROM claude_proposals WHERE number < 15 RETURNING number')], [', nor if nobody knows the request', () => {
    for (const other of world.others) Object.assign(other, {head: {...world.pull!.head, ref: 'claude/ask-000000000000'}})
    world.rows('DELETE FROM claude_proposals WHERE number < 15 RETURNING number')
  }]])('doesn’t keep the hourly check from anything else%s', async (_, prepare) => {
    for (const other of world.others) Object.assign(other, {state: 'closed'})
    prepare()
    vi.setSystemTime(Date.now() + 1000)
    await open({number: 30})
    world.checks = 'success'
    await world.checkUp()
    expect(inRoom()).toHaveLength(1)
  })
})

it.each(['with the request', 'later in the thread'])('waits when a picture came %s, and so does the next request', async when => {
  enter({ownerSkipsApproval: true})
  const picture = {msgtype: 'm.image', filename: 'a.png', url: 'mxc://x/one'}
  const {id} = await world.write(OWNER, '@Claude show the weekday', when === 'with the request' ? picture : {})
  const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}}
  if (when === 'with the request') await world.write(OWNER, 'and in green', inThread)
  else {
    await world.write(OWNER, 'a.png', {...picture, ...inThread})
    await world.session()
    await world.session({seen: 1})
  }
  vi.setSystemTime(Date.now() + 1000)
  await world.openPull()
  await world.finishChecks('success')
  expect(world.last().body).toContain('because a picture came with the request')
  await world.write(OWNER, '@Claude show the year')
  await world.openPull({number: 13})
  await world.finishChecks('success')
  expect(world.last().body).toContain('another request with somebody else’s words')
  expect(world.merges).toEqual([])
})

it('waits when an earlier request in the thread came with a picture', async () => {
  enter({ownerSkipsApproval: true})
  const {id} = await world.write(OWNER, '@Claude show the weekday')
  await world.write(OWNER, 'a.png', {msgtype: 'm.image', url: 'mxc://x/one', 'm.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}})
  await world.session({seen: 1, state: 'leaving'})
  vi.setSystemTime(Date.now() + 30 * 60 * 60 * 1000)
  await world.write(OWNER, '@Claude and the year', {'m.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: false, 'm.in_reply_to': {event_id: '$claude-0'}}})
  vi.setSystemTime(Date.now() + 1000)
  await world.openPull()
  await world.finishChecks('success')
  expect(world.last().body).toContain('because a picture came with the request')
  expect(world.merges).toEqual([])
})

it('counts a request with somebody else’s words as active when its change is merged', async () => {
  enter({ownerSkipsApproval: true})
  const id = world.put(FRIEND, {msgtype: 'm.text', body: 'weekdays!'})
  await world.write(OWNER, '@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
  await world.openPull()
  vi.setSystemTime(Date.now() + 30 * 60 * 60 * 1000)
  Object.assign(world.pull!, MERGED)
  await world.webhook('pull_request', {pull_request: {number: 12}})
  await world.write(OWNER, '@Claude show the year')
  await world.openPull({number: 13})
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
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
  world.others = others.map(other => ({...world.pull, ...other}))
  await world.checkUp()
  expect(looked).toHaveBeenCalledTimes(3)
  for (let hour = 0; hour < 3; hour++) {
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

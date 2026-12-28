// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, MERGED, OWNER, type World} from './world.testing'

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
/** What was said in the thread of the message about it, and to whom. */
const notes = () => world.sent.filter(({content}) => 'm.relates_to' in content).map(({body, content}) => [body.split(' Please look again')[0], content['m.relates_to'], content['m.mentions']])
const noteUnder = (id: string, words: string) => [words, expect.objectContaining({rel_type: 'm.thread', event_id: id}), {user_ids: [OWNER]}]
const inRoom = () => world.sent.filter(({content}) => !('m.relates_to' in content))

describe('a pull request that didn’t start in the chat', () => {
  it('is posted once it’s ready, for the owner to approve', async () => {
    await open()
    expect(world.sent).toEqual([])
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
    const {body, content} = world.last()
    expect(body).toMatch(/^The pull request is ready for review\. It says:\n│ Show the weekday\n[^]*│ Dates show the weekday\.\n[^]*│ Not tested: A real iPhone/)
    expect(body).toMatch(/\n\n1 file, \+3 −1 lines\.\nhttps:\/\/github\.com\/Stvad\/achat\/pull\/12\n\nThe checks passed\. It needs the owner’s approval, because it didn’t start with a request here[^\n]* The owner merges it with their fingerprint: https:\/\/merge\.example\/12$/)
    expect(content).not.toHaveProperty('m.relates_to')
    expect(content['m.mentions']).toEqual({user_ids: [OWNER]})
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

  it('merges when the owner approves it, and its message says so and shows how far it is', async () => {
    await open()
    await world.finishChecks('success')
    const {id} = world.last()
    await world.sign()
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(world.shown(id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\.\n│ Show the weekday\n/)
    world.live = 'a'.repeat(40)
    world.contained = ['merge-commit']
    await world.finishDeploy('success')
    expect(world.marks(id)).toBe('🔀🚀')
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}, {key: '🚀', whose: OWNER}])
    expect(world.sent).toHaveLength(1)
  })

  it('never merges by itself', async () => {
    enter({ownerSkipsApproval: true})
    await open()
    await world.finishChecks('success')
    await world.checkUp()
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
    expect(world.marks(world.last().id)).toBe('🔀')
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

describe('the daily update of the engine', () => {
  const ROBOT = {login: 'github-actions[bot]', id: 41898282}
  const WHY = '**The owner has to agree before this goes live:**\n\n- The code that stores things on a device changed: `store.rs`.'
  const UPDATE = {
    user: ROBOT, head: {...OTHER.head, ref: 'engine-update'}, title: 'The engine moves to Sable’s version of 28 December',
    body: `${WHY}\n\n## What changed\n\nachat’s engine is brought up to date.\n\n## Not tested\n\nNothing was tried on a phone.\n\n## To read before this goes live\n\nThe titles.`,
  }
  const FILES = [{filename: 'engine/lock.json', additions: 4, deletions: 3}, {filename: 'engine/patches/0007-one.patch', additions: 20, deletions: 50}, {filename: 'engine/upstream.json', additions: 1, deletions: 1}]
  /** The run that GitHub makes when its own token opens a pull request or pushes to it. */
  const WAITS = {status: 'completed', conclusion: 'action_required', created_at: '2026-12-25T00:00:01Z', head_repository: {full_name: 'Stvad/achat'}, pull_requests: [{number: 12, base: {ref: 'main'}}]}
  beforeEach(() => { world.files = FILES })

  it('is posted once somebody has marked it as ready and it passed, and says first whether the owner has to agree, and why', async () => {
    world.checks = 'action_required'
    await open({...UPDATE, draft: true})
    // The workflow has the branch checked by itself, without what `main` has by now.
    world.otherRuns = [{...WAITS, event: 'workflow_dispatch', conclusion: 'success'}]
    await world.finishChecks('success')
    world.checks = 'action_required'
    world.pull!.draft = false
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await world.checkUp()
    expect(world.sent).toEqual([])
    await world.finishChecks('success')
    expect(inRoom()).toHaveLength(1)
    expect(world.last().body).toMatch(/^The pull request is ready for review\. It says:\n│ The engine moves to [^\n]*\n│ \n│ \*\*The owner has to agree before this goes live:\*\*\n│ \n│ - The code that stores[^\n]*\n│ \n│ achat’s engine is brought up to date\.\n│ \n│ Not tested: Nothing was tried on a phone\.\n\n3 files/)
    expect(world.last().body).toMatch(/because it changes the engine, which holds keys and messages\. Whether a session has read this commit is in the comments on GitHub\. The owner merges it with their fingerprint: https:\/\/merge\.example\/12$/)
  })

  it('merges with the owner’s passkey, and the page says first why, too', async () => {
    await open(UPDATE)
    await world.finishChecks('success')
    expect((await world.button().show(12))!.view.change).toMatchObject({problem: null, what: `${WHY}\n\nachat’s engine is brought up to date.`})
    expect(await world.sign()).toBeNull()
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
  })

  it('that waits for somebody to let its checks run hasn’t failed', async () => {
    await open(UPDATE)
    await world.finishChecks('success')
    const {id, body} = world.last()
    world.otherRuns = [{...WAITS, created_at: '2026-12-25T01:00:00Z'}]
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toBe(body)
    expect(await world.sign()).toContain('nothing to sign')
  })

  // The scheduled task and the workflow do this, or a session that repairs something.
  it('has one message, which says why the owner has to agree now, whatever happened to it since', async () => {
    const READ = 'Whether a session has read this commit is in the comments on GitHub.'
    const told = () => world.webhook('pull_request', {pull_request: {number: 12}})
    const bodyOf = (reason: string) => UPDATE.body.replace('The code that stores things on a device changed: `store.rs`.', reason)
    await open(UPDATE)
    await world.finishChecks('success')
    const {id} = world.last()
    const isAsking = (reason: string) => {
      expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
      expect(world.shown(id).split('\n').filter(line => line.startsWith('│ - '))).toEqual([`│ - ${reason}`])
      expect(world.shown(id)).toContain(READ)
    }
    const isOnHold = async (why: string) => {
      expect(world.shown(id).split('\n')[0]).toContain(why)
      expect(world.shown(id)).not.toContain(READ)
      expect(await world.openPage()).toBeNull()
    }

    const before = (await world.openPage())!
    world.pull!.body = bodyOf('The task has found something odd.')
    await told()
    isAsking('The task has found something odd.')
    expect(world.last().body).toContain('The title or description of the pull request has changed.')
    expect(await world.sign(before)).toContain('description has changed')

    // Sable has something newer: the text comes first, then the commit, and the checks that nobody has allowed.
    world.pull!.draft = true
    await told()
    await isOnHold('is a draft again')
    world.pull!.body = bodyOf('A package is new.')
    await told()
    world.checks = 'action_required'
    world.pull!.head.sha = 'bbb'
    await told()
    world.pull!.draft = false
    await told()
    await isOnHold('is a draft again')
    await world.finishChecks('success')
    isAsking('A package is new.')
    expect(world.last().body).toContain('The pull request has new commits, and their checks passed.')

    await push('ccc')
    await isOnHold('has changed')
    await world.finishChecks('failure')
    await isOnHold('its checks failed')
    world.hasConflict = true
    await world.finishChecks('success')
    await isOnHold('it doesn’t fit with other changes')
    expect(world.shown(id)).toContain('Whoever made it has to bring it up to date.')
    world.hasConflict = false
    world.pull!.body = bodyOf('A session has repaired a patch.')
    await told()
    isAsking('A session has repaired a patch.')

    expect(inRoom()).toHaveLength(1)
    expect(world.merges).toEqual([])
    expect(await world.sign()).toBeNull()
    expect(world.merges).toEqual([{sha: 'ccc', number: '12'}])
    expect(world.shown(id)).toMatch(/^It’s merged\./)
  })
})

it.each([['closed', {state: 'closed'}, 1], ['changed', {title: 'Show the month'}, 2]])('a first message says that it doesn’t count if the pull request was %s before it arrived', async (_, over, messages) => {
  await open()
  let isFirst = true
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (isFirst && url.includes('/send/')) {
      isFirst = false
      Object.assign(world.pull!, over)
      await world.webhook('pull_request', {pull_request: {number: 12}})
    }
    return world.fakeFetch(url, init)
  })
  await world.finishChecks('success')
  for (let minute = 0; minute < 3; minute++) await world.nextMinute()
  const shown = inRoom().map(({id}) => world.shown(id))
  expect(shown).toHaveLength(messages)
  expect(shown.at(-1)).toMatch(/^This doesn’t count/)
  expect(shown.filter(text => text.startsWith('The pull request is ready'))).toHaveLength(messages - 1)
})

describe('after a new push', () => {
  const WORDS = '│ Show the weekday\n│ \n│ Dates show the weekday.\n│ \n│ Not tested: A real iPhone.'
  const LINK = 'https://github.com/Stvad/achat/pull/12'
  beforeEach(async () => {
    await open()
    await world.finishChecks('success')
  })

  it('the message says that it isn’t ready, and then the new result, with a note in its thread', async () => {
    const [{id: first}] = world.sent
    await push('bbb')
    expect(world.sent).toHaveLength(1)
    expect(world.shown(first)).toBe(`Not ready for review right now: the pull request has changed. I’ll say so in the thread here when it’s ready.\n${WORDS}\n\n${LINK}`)
    expect(await world.openPage()).toBeNull()
    await world.finishChecks('success')
    expect(world.shown(first)).toBe(inRoom()[0].body)
    expect(inRoom()).toHaveLength(1)
    expect(notes()).toEqual([noteUnder(first, 'The pull request has new commits, and their checks passed.')])
    await world.sign()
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
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\.[^]*│ Delete drafts/)
    expect(world.shown(id)).not.toContain('weekdays')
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

  it('an approval of what was there before doesn’t count for what came later', async () => {
    const old = (await world.openPage())!
    world.checks = 'running'
    expect(await world.sign(old), 'nobody asked early here').toContain('checks are running again')
    await push('bbb')
    await world.finishChecks('success')
    expect(await world.sign(old)).toContain('has changed since')
    expect(world.merges).toEqual([])
  })

  it('an approval doesn’t count for what was pushed, though GitHub never told us', async () => {
    world.pull!.head.sha = 'bbb'
    expect(await world.sign()).toContain('has changed since')
    expect(world.merges).toEqual([])
  })

  it('an approval doesn’t count for a description that has changed since', async () => {
    world.pull!.body = '## What changed\nIt deletes drafts. Don’t merge it yet.'
    expect(await world.sign()).toContain('title or description has changed')
    expect(world.merges).toEqual([])
    const [{id}] = inRoom()
    expect(world.shown(id)).toContain('It deletes drafts')
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(inRoom()).toHaveLength(1)
    expect(notes()).toEqual([noteUnder(id, 'The title or description of the pull request has changed.')])
    await world.sign()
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
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
    expect(notes()).toEqual([noteUnder(id, 'The pull request passed its checks, and may have changed.')])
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
    const [{id}] = inRoom()
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
    expect([inRoom().length, notes().length]).toEqual([1, 1])
  })

  it('a slow look doesn’t ask for what a later one has taken back', async () => {
    const [{id}] = world.sent
    await push('bbb')
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && url.includes('/event/')) {
        isFirst = false
        await push('ccc')
        world.pull!.draft = true
        await world.webhook('pull_request', {pull_request: {number: 12}})
        await world.finishChecks('failure')
        world.pull!.draft = false
        await world.webhook('pull_request', {pull_request: {number: 12}})
      }
      return world.fakeFetch(url, init)
    })
    await world.finishChecks('success')
    expect(isFirst).toBe(false)
    expect(world.shown(id)).toMatch(/^The pull request can’t go in/)
    expect(notes()).toEqual([])
  })

  /** Has the first change of the message reach the homeserver only after `meanwhile`. */
  const delayEdit = (meanwhile: () => Promise<unknown>) => {
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && String(init?.body).includes('m.replace')) {
        isFirst = false
        await meanwhile()
      }
      return world.fakeFetch(url, init)
    })
  }
  const settle = async () => { for (let minute = 0; minute < 3; minute++) await world.nextMinute() }

  it('a change that arrives after a later one is put right, without a note about it', async () => {
    const [{id}] = world.sent
    await push('bbb')
    delayEdit(async () => {
      world.pull!.draft = true
      await world.webhook('pull_request', {pull_request: {number: 12}})
    })
    await world.finishChecks('success')
    await settle()
    expect(world.shown(id)).toMatch(/^Not ready for review right now: the pull request is a draft again/)
    expect(notes()).toEqual([])
  })

  it('a change that arrives after a later one with the same result is put right, and the owner told once', async () => {
    const [{id}] = world.sent
    delayEdit(async () => {
      world.pull!.draft = false
      await world.webhook('pull_request', {pull_request: {number: 12}})
    })
    world.pull!.draft = true
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await settle()
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
    expect(notes().length).toBeLessThanOrEqual(1)
  })

  it.each([['merged', MERGED, /^It’s merged\./], ['closed', {state: 'closed'}, /closed without merging/]])('a change that arrives after it was %s doesn’t ask for anything', async (_, over, says) => {
    const [{id}] = world.sent
    await push('bbb')
    delayEdit(async () => {
      Object.assign(world.pull!, over)
      await world.webhook('pull_request', {pull_request: {number: 12}})
    })
    await world.finishChecks('success')
    await settle()
    expect(world.shown(id)).toMatch(says)
    expect(notes().join()).not.toContain('look again')
  })

  it.each([['closed', {state: 'closed'}, {state: 'open'}, /closed without merging/], ['a draft', {draft: true}, {draft: false}, /^Not ready/]])('a slow look doesn’t ask when it’s %s again as before', async (_, over, back, says) => {
    const [{id}] = world.sent
    const change = (to: object) => {
      Object.assign(world.pull!, to)
      return world.webhook('pull_request', {pull_request: {number: 12}})
    }
    await change(over)
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && url.includes('/event/')) {
        isFirst = false
        await change(over)
      }
      return world.fakeFetch(url, init)
    })
    await change(back)
    await settle()
    expect(world.shown(id)).toMatch(says)
    expect(notes()).toEqual([])
  })

  it('the owner hears of it again, though the answer to the last note was lost', async () => {
    world.pull!.body += ' And times.'
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (String(init?.body).includes('Please look again')) throw new Error('away')
      return response
    })
    await world.webhook('pull_request', {pull_request: {number: 12}})
    vi.stubGlobal('fetch', world.fakeFetch)
    for (const draft of [true, false]) {
      world.pull!.draft = draft
      await world.webhook('pull_request', {pull_request: {number: 12}})
    }
    expect(notes()).toHaveLength(2)
  })

  it('a ✅ on the note is told where to merge that one, not a later request’s of the thread', async () => {
    const [{id}] = world.sent
    await world.write(OWNER, '@Claude make it bold', {'m.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}})
    const mine = world.pull
    await world.openPull({number: 13})
    world.others = [{...world.pull, number: 13}]
    world.pull = mine
    world.pull!.body += ' And times.'
    world.checks = 'success'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    const note = world.sent.find(({body}) => body.includes('Please look again'))!
    expect(note.body).toContain(LINK)
    await world.react(OWNER, note.id)
    expect(world.last().body).toContain('https://merge.example/12')
  })

  it('nothing new is said when only the checks run again', async () => {
    world.checks = 'running'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    await world.finishChecks('success')
    expect(world.sent).toHaveLength(1)
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('a draft can’t be merged, and the owner is told when it’s ready again, each time and with the same commit too', async () => {
    const [{id}] = world.sent
    world.pull!.draft = true
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toMatch(/^Not ready for review right now: the pull request is a draft again\./)
    for (const draft of [false, true, false]) {
      world.pull!.draft = draft
      await world.webhook('pull_request', {pull_request: {number: 12}})
    }
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
    const note = noteUnder(id, 'The pull request is no longer on hold. Nothing in it has changed.')
    expect([inRoom().length, notes()]).toEqual([1, [note, note]])
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('closing it is said in the message, and opening it again asks anew', async () => {
    const [{id}] = world.sent
    world.pull!.state = 'closed'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect([world.sent.length, world.shown(id)]).toEqual([1, expect.stringMatching(/closed without merging[^]*\n│ Dates show the weekday/)])
    world.pull!.state = 'open'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.shown(id)).toMatch(/^The pull request is ready for review\./)
    expect([inRoom().length, notes().length]).toEqual([1, 1])
  })

  it('what merging it does can change without a push, and the note says so', async () => {
    const [{id}] = world.sent
    world.files = [{...world.files[0], patch: '+other'}]
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(notes()).toEqual([noteUnder(id, 'What merging the pull request does has changed.')])
  })

  it('a deleted message isn’t changed: there’s a new one', async () => {
    world.events.get(world.sent[0].id)!.content = {}
    await push('bbb')
    await world.finishChecks('success')
    expect([inRoom().length, notes().length]).toEqual([2, 0])
    await world.sign()
    expect(inRoom().map(({id}) => world.marks(id))).toEqual(['', '🔀'])
    expect(world.shown(inRoom()[1].id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\./)
  })

  it.each([['the message', 1], ['the note', 2]])('%s that couldn’t be sent is made up for, and the note says the same', async (_, nth) => {
    const [{id}] = world.sent
    world.pull!.body += ' And times.'
    let sends = 0
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/send/') && ++sends === nth ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(notes()).toEqual([])
    await world.nextMinute()
    expect(world.shown(id)).toContain('And times.')
    expect(notes()).toEqual([noteUnder(id, 'The title or description of the pull request has changed.')])
  })

  it('a message that couldn’t be told that it’s outdated is told at the next look', async () => {
    const [{id}] = world.sent
    world.refusesMessages = 1
    await push('bbb')
    expect(world.shown(id)).toMatch(/^The pull request is ready/)
    await world.nextMinute()
    expect(world.shown(id)).toMatch(/^Not ready/)
  })
})

it('shows it when it was merged from the owner’s computer', async () => {
  world.files = [{filename: '.github/CODEOWNERS', additions: 1, deletions: 0}]
  await open()
  await world.finishChecks('success')
  expect(world.last()).toMatchObject({body: expect.stringContaining('needs the owner’s computer'), content: {'m.mentions': {user_ids: [OWNER]}}})
  Object.assign(world.pull!, MERGED)
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.marks(world.last().id)).toBe('🔀')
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

it('has a request in its thread wait for the owner, because the pull request’s words aren’t the asker’s', async () => {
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

  it('says what became of it, though we couldn’t note that we posted it', async () => {
    await open()
    breakWrite(/SET message_id/)
    await world.finishChecks('success')
    const approved = (await world.openPage())!
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000) // the homeserver has forgotten what was said, so that it doesn't recognize it
    await world.sign(approved)
    expect(world.merges).toHaveLength(1)
    expect(world.shown(world.last().id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\./)
    expect(world.marks(world.last().id)).toBe('🔀')
  })

  it('posts a result once, though we couldn’t note it', async () => {
    await open()
    breakWrite(/SET message_id/)
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
  })

  it('merges a request’s pull request once it’s approved, whatever failed when we first heard of it', async () => {
    await world.write(OWNER, '@Claude show the weekday')
    for (const pattern of [/INTO claude_proposals/, /UPDATE claude_proposals/, /UPDATE claude_runs/]) {
      breakWrite(pattern)
      await world.openPull()
    }
    await world.finishChecks('success')
    await world.sign().catch(() => {}) // what fails last may be a note about it
    expect(world.merges).toHaveLength(1)
  })

  it('has a request wait for the owner that quotes an outdated result, though that couldn’t be replaced', async () => {
    enter({ownerSkipsApproval: true})
    await open()
    await world.finishChecks('success')
    const {id} = world.last()
    world.pull!.head.sha = 'bbb'
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes('m.replace') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(notes()).toEqual([])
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

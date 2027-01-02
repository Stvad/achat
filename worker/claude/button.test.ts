// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Approved} from '../../merge/door'
import {createWorld, FRIEND, MERGED, OWNER, PAGE, ROOM, type World} from './world.testing'

// What becomes of a signature. That there was one, merge/door.test.ts checks.

const WORKFLOW = [{filename: '.github/workflows/deploy.yml', additions: 1, deletions: 0}]
const OWNERS = [{filename: '.github/CODEOWNERS', additions: 1, deletions: 0}]
const SERVER = [{filename: 'scripts/upload.mjs', additions: 1, deletions: 2}]
const elsewhere = {head: {ref: 'claude/share-location', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
let world: World
const ready = async (over: object = {}) => {
  await world.openPull(over)
  await world.finishChecks('success')
}
const shown = async (number = 12) => (await world.button().show(number))!
const read = async () => (await shown()).approve!
const press = (approved?: Approved, device?: string) => world.sign(approved, device)

const mergedElsewhere = async () => {
  Object.assign(world.pull!, MERGED)
  await world.webhook('pull_request', {pull_request: {number: 12}})
}

/** The main branch moves each time that a token for workflows has been asked for, so right before the merge. */
const moving = () => vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const response = await world.fakeFetch(url, init)
  if (String(init?.body).includes('"workflows"')) Object.assign(world, {main: `${world.main}+`})
  return response
})

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
})
afterEach(() => vi.useRealTimers())

describe('what the page shows', () => {
  it('is what the last look found, without asking anybody', async () => {
    world.files = [...SERVER, {filename: 'src/app/dates.ts', additions: 3, deletions: 1}]
    await ready({title: 'Show \u202ethe weekday'})
    vi.stubGlobal('fetch', () => Promise.reject(new Error('Nobody may be asked')))
    const {approve} = await shown()
    expect(await shown()).toEqual({
      view: {state: 'open', change: {
        commit: 'aaa', since: Date.now() - 1, version: `aaa-${approve!.changes}-${approve!.words}`, // when it was opened, a call before the checks passed
        title: 'Show the weekday', what: 'Dates show the weekday.', notTested: 'A real iPhone.', hasMore: false, review: null, problem: null, workflows: [], isRunning: false, isApproved: false,
        files: [{path: 'scripts/upload.mjs', added: 1, removed: 2}, {path: 'src/app/dates.ts', added: 3, removed: 1}], parts: ['the tools that test, build and deploy'],
      }},
      approve: {pull: 12, sha: 'aaa', changes: expect.stringMatching(/^[0-9a-f]{64}$/), words: expect.stringMatching(/^[0-9a-f]{64}$/)},
    })
  })

  it('is nothing before the checks have passed, once they fail, or for one we don’t follow', async () => {
    await world.openPull({number: 12, ...elsewhere})
    const nothing = {view: {state: 'open', change: null}, approve: null}
    expect(await shown()).toEqual(nothing)
    await world.finishChecks('success')
    expect((await shown()).approve).not.toBeNull()
    await world.finishChecks('failure')
    expect(await shown()).toEqual(nothing)
    expect(await world.button().show(13)).toBeNull()
  })

  it('is nothing for one that has a conflict, is a draft, or goes elsewhere', async () => {
    for (const [over, conflict] of [[{}, true], [{draft: true}, false], [{base: {ref: 'other'}}, false]] as const) {
      await ready({number: 20, ...elsewhere})
      expect((await shown(20)).approve).not.toBeNull()
      world.hasConflict = conflict
      await ready({number: 20, ...elsewhere, ...over})
      expect([over, (await shown(20)).approve]).toEqual([over, null])
      world.hasConflict = false
    }
  })

  it('names the workflows that it changes, also one that’s renamed or goes away', async () => {
    world.files = [...SERVER, {filename: 'docs/old.yml', previous_filename: '.github/workflows/old.yml', additions: 0, deletions: 0}, ...WORKFLOW]
    await ready()
    expect(await shown()).toMatchObject({view: {change: {problem: null, workflows: ['.github/workflows/old.yml', '.github/workflows/deploy.yml'], parts: expect.arrayContaining(['how checks and deploys run'])}}, approve: {sha: 'aaa'}})
  })

  it('goes in with its commits, or as one if they say something that GitHub obeys', async () => {
    await ready()
    await press()
    world.commits = ['The first', 'Dates [skip ci]']
    await world.openPull({number: 13})
    await world.finishChecks('success')
    await press(await read())
    expect(world.methods).toEqual(['merge', 'squash'])
  })

  it('says why the button can’t merge the rest of .github, or more files than there’s a list of', async () => {
    world.files = [...OWNERS, ...WORKFLOW]
    await ready()
    expect(await shown()).toMatchObject({view: {change: {problem: expect.stringContaining('owner’s computer')}}, approve: null})
    world.files = Array.from({length: 300}, (_, i) => ({filename: `src/app/a${i}.ts`, additions: 1, deletions: 0}))
    world.pull!.head.sha = 'bbb'
    await world.finishChecks('success')
    expect(await shown()).toMatchObject({view: {change: {problem: expect.stringContaining('more files')}}, approve: null})
  })

  it('says so if merging it changes something that its page on GitHub may not show', async () => {
    const [seen, unseen] = [{filename: 'src/app/dates.ts', additions: 1, deletions: 0, patch: '@@\n+a\n+b'}, {filename: 'worker/index.ts', additions: 0, deletions: 1, patch: '@@\n-check()'}]
    const tryWith = async (files: World['files'], onPage: World['files'], sha: string) => {
      Object.assign(world, {files, onPage})
      world.pull!.head.sha = sha
      await world.finishChecks('success')
      const {view: {change}, approve} = await shown()
      return [change!.problem?.includes('newest main') ?? false, approve === null, change!.parts.some(part => part.includes('page on GitHub'))]
    }
    await world.openPull()
    const [no, yes] = [[true, true, true], [false, false, false]]
    expect(await tryWith([seen, unseen], [seen], 'a1')).toEqual(no)
    expect(world.last().body).toMatch(/^The pull request can’t be approved any more\. Merging it changes something/)
    expect(world.shown(world.sent.at(-2)!.id)).toMatch(/^The pull request can’t be approved yet\. It says:\n│ [^]*something that its page on GitHub may not show.*ask to merge the newest main/)
    await world.react(OWNER, world.last().id)
    expect(world.last().body).toMatch(/A ✅ doesn’t merge anything\. Merging it.*newest main/)
    for (const [index, other] of [{...seen, patch: '@@\n+a'}, {...seen, patch: '@@\n+a\n+c'}, {...seen, patch: null}, {...seen, status: 'removed'}, {...seen, previous_filename: 'src/app/x.ts'}].entries()) expect([other, await tryWith([seen], [other], `b${index}`)]).toEqual([other, no])
    expect(await tryWith([{...seen, patch: '@@\n+a\n+a'}], [seen], 'c1')).toEqual(no)
    // A part of it is in the main branch by now.
    const [one, two] = [{...seen, patch: '@@ -5,1 +5,2 @@ show()\n x\n+a'}, {...seen, patch: '@@ -1,1 +1,2 @@ show()\n x\n+a\n@@ -9,1 +10,2 @@ hide()\n x\n+b'}]
    expect(await tryWith([one], [two, unseen], 'd1')).toEqual(yes)
    for (const [index, patch] of ['@@ -5,1 +5,2 @@ show()\n y\n+a', '@@ -5,1 +5,2 @@ hide()\n x\n+a'].entries()) expect([patch, await tryWith([{...seen, patch}], [two], `e${index}`)]).toEqual([patch, no])
    const picture = {filename: 'public/a.png', additions: 0, deletions: 0, patch: null}
    expect(await tryWith([{...picture, status: 'added'}], [{...picture, status: 'added'}], 'd2')).toEqual(yes)
    // It becomes the same, but maybe from something else.
    expect(await tryWith([picture], [picture], 'd3')).toEqual(no)
    world.hasNewestMain = true
    expect(await tryWith([picture], [picture], 'd4')).toEqual(yes)
  })

  it('still is all of that once it’s merged, with nothing to approve', async () => {
    world.files = SERVER
    await ready()
    const {view} = await shown()
    await press()
    expect(await shown()).toEqual({view: {...view, state: 'merged'}, approve: null})
  })

  it('is what was merged, also if that was done elsewhere because the button couldn’t', async () => {
    world.files = OWNERS
    await ready()
    expect((await shown()).view.change!.problem).not.toBeNull()
    await mergedElsewhere()
    expect(await shown()).toMatchObject({view: {state: 'merged', change: {commit: 'aaa', files: [{path: '.github/CODEOWNERS'}], problem: null, isRunning: false}}, approve: null})
  })

  it.each([['commit', () => { world.pull!.head.sha = 'bbb' }], ['description', () => { world.pull!.body = '## What changed\nSomething else.' }]])('is only that it was merged if that had another %s than the last look saw', async (_, change) => {
    await ready()
    change()
    await mergedElsewhere()
    expect(await shown()).toEqual({view: {state: 'merged', change: null}, approve: null})
  })

  it('is only that it was merged if an older version noted that, and its last look saw another commit', async () => {
    await ready()
    await press()
    await world.env.DB.prepare("UPDATE claude_proposals SET seen_sha = 'bbb'").bind().run()
    expect(await shown()).toEqual({view: {state: 'merged', change: null}, approve: null})
  })

  it('isn’t changed by a slower look that ends after it was merged', async () => {
    await world.openPull()
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && init?.method === 'DELETE' && url.includes('/git/refs/')) {
        isFirst = false
        world.pull!.body = '## What changed\nSomething else.'
        await mergedElsewhere()
      }
      return world.fakeFetch(url, init)
    })
    await world.finishChecks('success')
    expect(isFirst).toBe(false)
    expect(await shown()).toEqual({view: {state: 'merged', change: null}, approve: null})
  })

  it('is still there if a review had left a mark', async () => {
    await ready()
    await world.env.DB.prepare("UPDATE claude_proposals SET found = json_set(found, '$.approve.words', json_extract(found, '$.approve.words') || '+a mark')").bind().run()
    await mergedElsewhere()
    expect((await shown()).view.change).not.toBeNull()
  })

  it('is only that it was closed, if it was', async () => {
    await ready()
    Object.assign(world.pull!, {state: 'closed'})
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(await shown()).toEqual({view: {state: 'closed', change: null}, approve: null})
  })
})

/** What Claude's messages say, as they read now, of who approved it. */
const approvedOn = () => world.sent.map(({id}) => /The owner approved it with their passkey on (.+)\.$/.exec(world.shown(id))?.[1]).filter(Boolean)
describe('a signature', () => {
  it('merges, and the message about it says that it was the passkey, without another one', async () => {
    world.files = SERVER
    await ready()
    const sent = world.sent.length
    expect(await press()).toBeNull()
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(world.shown(world.last().id)).toMatch(/^The pull request is ready for review[^]*\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
    expect(world.sent).toHaveLength(sent)
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}])
  })

  it('is told of in the room for a pull request that has no message there', async () => {
    await ready({number: 20, ...elsewhere})
    const {approve} = await shown(20)
    await world.env.DB.prepare('UPDATE claude_proposals SET message_id = NULL').bind().run()
    expect(await press(approve!)).toBeNull()
    expect(world.shown(world.last().id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\.\n│ [^]*pull\/20$/)
    expect(world.marks(world.last().id)).toBe('🔀')
  })

  it.each([
    ['was deleted', () => { world.events.get(world.last().id)!.content = {} }],
    ['isn’t known, from before that was noted', () => void world.rows('UPDATE claude_proposals SET offer_id = NULL, result_id = NULL RETURNING number')],
  ])('is told of in words, to the owner, if the message about it %s', async (_, happens) => {
    await ready()
    const approved = await read()
    happens()
    world.refusesMessages = 1
    await expect(press(approved)).rejects.toThrow()
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.last()).toMatchObject({body: 'It’s merged. The owner approved it with their passkey on iPhone.', content: {'m.mentions': {user_ids: [OWNER]}}})
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}])
  })

  it('is told of in words, to the owner, if the homeserver refuses for good to have the message changed, and not before', async () => {
    await ready()
    const approved = await read()
    world.refusesEdits = 502
    await expect(press(approved)).rejects.toThrow()
    expect(world.bodies().filter(body => body.startsWith('It’s merged'))).toEqual([])
    world.refusesEdits = 413
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.last()).toMatchObject({body: 'It’s merged. The owner approved it with their passkey on iPhone.', content: {'m.mentions': {user_ids: [OWNER]}}})
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}])
  })

  it('is told of in words, to the owner too, if the first message was deleted', async () => {
    world.invited.set(FRIEND, OWNER)
    const {id} = await world.write(FRIEND, '@Claude make it pink')
    await ready({number: 30})
    world.events.get(id)!.content = {}
    expect(await press((await shown(30)).approve!)).toBeNull()
    expect(world.last()).toMatchObject({body: 'It’s merged. The owner approved it with their passkey on iPhone.', content: {'m.mentions': {user_ids: [FRIEND, OWNER]}}})
  })

  it('is told of in the message about it also if that came only after the checks had passed', async () => {
    await world.openPull({draft: true})
    world.checks = 'success'
    Object.assign(world.pull!, {draft: false})
    await world.finishChecks('success')
    const {id} = world.last()
    expect(world.shown(id)).toContain('The checks passed.')
    expect(await press()).toBeNull()
    expect(world.shown(id)).toMatch(/^The pull request is ready for review[^]*\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
  })

  it('is told of also if the homeserver takes that only later', async () => {
    await ready()
    world.refusesMessages = 1
    await expect(press()).rejects.toThrow()
    expect(approvedOn()).toEqual([])
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(approvedOn()).toEqual(['iPhone'])
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}])
  })

  it('is told of once also if GitHub’s webhook is faster', async () => {
    await ready()
    const approved = await read()
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (url.endsWith('/pulls/12/merge') && isFirst) {
        isFirst = false
        await world.webhook('pull_request', {pull_request: {number: 12}})
      }
      return response
    })
    expect(await press(approved)).toBeNull()
    expect(approvedOn()).toEqual(['iPhone'])
  })

  it.each([
    {device: 'Mac', refused: 'first'}, {device: 'iPhone', refused: 'first'},
    {device: 'Mac', refused: 'second'}, {device: 'iPhone', refused: 'second'},
  ])('from this $device is told of although GitHub refuses the $refused of two at once, the other being from an iPhone, and its webhook is faster', async ({device, refused}) => {
    await ready()
    const approved = await read()
    const [isAsked, isOver] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    /** GitHub merges this one once the other has been refused. */
    const merges = async (url: string, init?: RequestInit) => {
      isAsked.resolve()
      await isOver.promise
      const response = await world.fakeFetch(url, init)
      await world.webhook('pull_request', {pull_request: {number: 12}})
      return response
    }
    const refuses = () => new Response('{}', {status: 405})
    let asked = 0
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/pulls/12/merge')) return world.fakeFetch(url, init)
      if ((++asked === 1) === (refused === 'second')) return merges(url, init)
      await isAsked.promise
      return refuses()
    })
    const [first, second] = refused === 'first' ? ['iPhone', device] : [device, 'iPhone']
    const pressed = [press(approved, first)]
    await vi.waitFor(() => expect(asked).toBe(1))
    pressed.push(press(approved, second))
    const [merged, other] = refused === 'first' ? pressed.reverse() : pressed
    expect(await other).not.toBeNull()
    isOver.resolve()
    expect(await merged).toBeNull()
    expect(approvedOn()).toEqual([device])
  })

  const note = (device: string | null) => world.env.DB.prepare('UPDATE claude_proposals SET signed_by = ?').bind(device).run()
  it.each([
    ['notes its device before the thread hears of it', async () => { await note('Mac') }],
    ['takes back its note, and GitHub can’t be asked after the merge', () => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch'))) }],
  ])('is told of with its own device when another one %s', async (_, happens) => {
    await ready()
    const approved = await read()
    let isMerged = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/pulls/12/merge')) {
        await note(null)
        isMerged = true
      } else if (isMerged && url.endsWith('/pulls/12')) {
        isMerged = false
        await happens()
        return fetch(url, init)
      }
      return world.fakeFetch(url, init)
    })
    await press(approved).catch(() => {})
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(approvedOn()).toEqual(['iPhone'])
  })

  it.each([
    ['was pushed to', () => void (world.pull!.head.sha = 'bbb'), 'has changed'],
    ['fails its checks', () => void (world.checks = 'failure'), 'haven’t passed'],
    ['is a draft again', () => void (world.pull!.draft = true), 'haven’t passed'],
    ['has a conflict', () => void (world.hasConflict = true), 'doesn’t fit'],
    ['would change something else', () => void (world.files = SERVER), 'something else than you read'],
    ['says something else', () => void (world.pull!.title = 'Harmless'), 'title or description'],
    ['goes to another branch', () => void (world.pull!.base.ref = 'other'), 'main branch'],
    ['was closed', () => void (world.pull!.state = 'closed'), 'merged or closed'],
    ['changes a workflow by now', () => void (world.files = WORKFLOW), 'something else'],
  ])('merges nothing if the pull request %s since the page was opened', async (_, change, why) => {
    await ready({number: 12, ...elsewhere})
    const approved = await read()
    change()
    expect(await press(approved)).toContain(why)
    expect(world.merges).toEqual([])
    expect((await shown()).approve).not.toEqual(approved)
    expect(world.rung).toEqual([])
  })

  it('merges nothing that has no button, whatever the page showed', async () => {
    await ready()
    world.files = OWNERS
    await world.finishChecks('success')
    const {approve} = JSON.parse((world.rows('SELECT found FROM claude_proposals')[0] as {found: string}).found) as {approve: Approved}
    expect(await press(approve)).toContain('owner’s computer')
    expect(world.merges).toEqual([])
  })

  it('isn’t for one that a newer pull request has replaced', async () => {
    await ready()
    const approved = await read()
    await ready({number: 13})
    expect(await press(approved)).toContain('newer pull request')
    expect(world.merges).toEqual([])
  })

  /** Has something happen after the Worker has looked up what merging changes, and before it merges. */
  const afterLooking = (happens: () => void) => {
    let isDone = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (!isDone && init?.method === 'DELETE') {
        isDone = true
        happens()
      }
      return response
    })
  }

  it('merges nothing else when the main branch moves in the last moment', async () => {
    await ready()
    const approved = await read()
    afterLooking(() => Object.assign(world, {main: 'main-1', files: SERVER}))
    expect(await press(approved)).toContain('something else than you read')
    expect(world.titles).toEqual([])
  })

  it('merges all the same when the main branch moves, and it still does the same', async () => {
    await ready()
    const approved = await read()
    afterLooking(() => { world.main = 'main-1' })
    expect(await press(approved)).toBeNull()
    expect(world.merges).toHaveLength(1)
  })

  it('isn’t passed on to GitHub for one that was closed in the last moment', async () => {
    await ready()
    const approved = await read()
    let hasLooked = false
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      hasLooked ||= init?.method === 'DELETE' // what merging it changes
      if (hasLooked) world.pull!.state = 'closed'
      return world.fakeFetch(url, init)
    })
    expect(await press(approved)).not.toBeNull()
    expect(world.titles).toEqual([])
  })

  it('is told of also if we never heard that the pull request was opened again, and GitHub’s webhook is faster', async () => {
    await ready()
    const approved = await read()
    await world.env.DB.prepare("UPDATE claude_proposals SET state = 'closed'").bind().run()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (url.endsWith('/pulls/12/merge')) await world.webhook('pull_request', {pull_request: {number: 12}})
      return response
    })
    expect(await press(approved)).toBeNull()
    expect(approvedOn()).toEqual(['iPhone'])
  })

  it('that led to nothing isn’t named when another commit is merged later', async () => {
    await ready()
    world.mergeAnswers = [502]
    await expect(press()).rejects.toThrow('502')
    Object.assign(world.pull!, MERGED, {head: {...world.pull!.head, sha: 'bbb'}})
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(approvedOn()).toEqual([])
    expect(world.rung.map(({key}) => key)).toEqual(['🔀'])
  })

  it('that GitHub refused isn’t named when the same commit is merged later on GitHub', async () => {
    await ready()
    for (const [status, why] of [[409, 'has changed'], [405, 'refused']] as const) {
      world.mergeAnswers = status === 409 ? [409, 409] : [status] // the first is tried once more
      expect(await press()).toContain(why)
    }
    Object.assign(world.pull!, MERGED)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(approvedOn()).toEqual([])
    expect(world.rung.map(({key}) => key)).toEqual(['🔀'])
  })

})

describe('a change to a workflow', () => {
  const wide = () => world.tokens.filter(({workflows}) => workflows)
  beforeEach(() => { world.files = [...WORKFLOW, ...SERVER] })

  it('merges with the owner’s passkey, and only that one step may touch workflows', async () => {
    await ready()
    expect([world.merges, wide()]).toEqual([[], []])
    expect(await press()).toBeNull()
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(wide()).toEqual([{contents: 'write', pull_requests: 'read', actions: 'read', workflows: 'write'}])
  })

  it('counts as approved only with the passkey: a merge by itself doesn’t say that it was', async () => {
    await ready()
    await press()
    expect(world.commitWords).toEqual(['Approved with the owner’s passkey.'])
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    await ready()
    expect(world.commitWords).toEqual(['Asked for in the group chat.'])
  })

  it('merges once its checks have passed, if it was approved before', async () => {
    await world.openPull()
    expect(await press()).toBeNull()
    expect([world.merges, wide()]).toEqual([[], []])
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('never merges by itself, where the owner’s plain requests do', async () => {
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    world.files = WORKFLOW
    await ready()
    expect([world.merges, wide()]).toEqual([[], []])
    expect(world.last().body).toContain('because it changes how checks and deploys run')
  })

  it('isn’t merged after another commit, or with failed checks', async () => {
    await ready()
    const approved = await read()
    world.checks = 'failure'
    expect(await press(approved)).toContain('haven’t passed')
    world.checks = 'success'
    world.pull!.head.sha = 'bbb'
    expect(await press(approved)).toContain('has changed')
    expect([world.merges, wide()]).toEqual([[], []])
  })

  it('isn’t merged if the main branch moves right before that', async () => {
    await ready()
    const approved = await read()
    moving()
    expect(await press(approved)).toContain('has changed')
    expect(world.merges).toEqual([])
  })

  const MISSING = 'GitHub doesn’t let my app change workflows'
  it('says so when the app may not do that', async () => {
    world.mayChangeWorkflows = false
    await ready()
    expect(await press()).toMatch(new RegExp(`${MISSING}.*“Workflows”.*Read and write`))
    expect(world.merges).toEqual([])
    world.mayChangeWorkflows = true
    expect(await press()).toBeNull()
  })

  it('says so, too, when GitHub refuses only the merge itself, but not when that’s about something else', async () => {
    await ready()
    let message = 'refusing to allow a GitHub App to create or update workflow `.github/workflows/deploy.yml` without `workflows` permission'
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.endsWith('/pulls/12/merge') ? new Response(JSON.stringify({message}), {status: 403}) : world.fakeFetch(url, init)))
    expect(await press()).toContain(MISSING)
    message = 'Required workflow "Check" is expected'
    expect(await press()).toContain('GitHub refused to merge it')
  })

  it('counts as failed, and not as forbidden, when GitHub only has no time for us', async () => {
    await ready()
    for (const status of [403, 429, 500]) {
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (String(init?.body).includes('"workflows"') ? new Response('{}', {status}) : world.fakeFetch(url, init)))
      await expect(press()).rejects.toThrow(String(status))
    }
    vi.stubGlobal('fetch', world.fakeFetch)
    expect(await press()).toBeNull()
  })

  it('says so in the chat when it was approved before the checks passed', async () => {
    world.mayChangeWorkflows = false
    await world.openPull()
    expect(await press()).toBeNull()
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(world.bodies()).toContainEqual(expect.stringContaining(`The owner’s approval no longer counts, because ${MISSING}`))
  })
})

describe('a change whose branch is older than a change to a workflow', () => {
  const wide = () => world.tokens.filter(({workflows}) => workflows)
  beforeEach(() => Object.assign(world, {files: SERVER, hasOldWorkflow: true}))

  it('merges with the passkey, though GitHub takes that for a change to the workflow', async () => {
    await ready()
    expect(await press()).toBeNull()
    expect([world.merges.length, wide().length]).toEqual([1, 1])
  })

  it('and once its checks have passed, if it was approved before', async () => {
    await world.openPull()
    expect(await press()).toBeNull()
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('isn’t tried again if the main branch has moved just then, because then it might be one', async () => {
    await ready()
    const approved = await read()
    moving()
    expect(await press(approved)).toContain('has changed')
    expect(world.merges).toEqual([])
    expect(wide().length).toBeGreaterThan(0)
  })

  it('nor if it was approved before, and then the passkey isn’t named when it’s merged some other way', async () => {
    await world.openPull()
    expect(await press()).toBeNull()
    moving()
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    vi.stubGlobal('fetch', world.fakeFetch)
    Object.assign(world.pull!, MERGED)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(approvedOn()).toEqual([])
    expect(world.rung.map(({key}) => key)).toEqual(['🔀'])
  })

  it('waits for the owner where plain requests merge by themselves', async () => {
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    world.hasOldWorkflow = true
    await ready()
    expect([world.merges, wide()]).toEqual([[], []])
    expect(world.last().body).toContain('The owner merges it with their fingerprint')
    expect(await press()).toBeNull()
    expect(world.merges).toHaveLength(1)
  })
})

it('merges nothing by itself when the main branch moves in the last moment, and looks again', async () => {
  world = createWorld({ownerSkipsApproval: true})
  let hasMoved = false
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await world.fakeFetch(url, init)
    if (!hasMoved && world.checks === 'success' && init?.method === 'DELETE') { // it has just looked what merging changes
      hasMoved = true
      Object.assign(world, {main: 'main-1', files: SERVER})
    }
    return response
  })
  await world.write(OWNER, '@Claude show the date')
  await ready()
  expect(hasMoved).toBe(true)
  expect(world.titles).toEqual([])
  expect(world.last().body).toContain('because it changes the tools that test, build and deploy')
})

describe('what Claude says about it', () => {
  const finishWith = async (files: World['files'], page: string | undefined = PAGE) => {
    Object.assign(world.env, {MERGE_PAGE: page})
    world.files = files
    await ready()
    return world.last()
  }

  it('is where the button is, for all that it can merge', async () => {
    expect(world.shown((await finishWith(SERVER)).id)).toMatch(/It needs the owner’s approval, because .*\. The owner merges it with their fingerprint: https:\/\/merge\.example\/12$/)
  })

  it('is the computer for the rest of .github, or as long as there’s no page', async () => {
    expect((await finishWith(OWNERS)).body).toContain('owner’s computer')
    await world.react(OWNER, world.last().id)
    expect(world.last().body).toContain('owner’s computer')
    expect(world.bodies().join()).not.toContain(PAGE)
  })

  it('has no such link without the setting', async () => {
    expect((await finishWith(SERVER, '')).body).toContain('owner’s computer')
    expect(world.bodies().join()).not.toContain('fingerprint')
  })

  it('is told to the owner, in the room', async () => {
    await world.button().tell('added-1', 'A new device')
    await world.button().tell('added-1', 'A new device')
    expect(world.sent.filter(({body}) => body === 'A new device')).toEqual([expect.objectContaining({content: {msgtype: 'm.text', body: 'A new device', 'm.mentions': {user_ids: [OWNER]}}})])
    expect(world.requested.at(-1)).toContain(encodeURIComponent(ROOM))
  })
})

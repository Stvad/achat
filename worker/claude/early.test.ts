// @vitest-environment node
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, MERGED, OWNER, PAGE, PNG, type World} from './world.testing'

// The owner approves something while its checks still run: it merges once they pass, and only what they signed.

let world: World
let thread: string
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  thread = (await world.write(OWNER, '@Claude show the weekday')).id
  await world.session()
  pass(1)
})
afterEach(() => vi.useRealTimers())

const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
const writeInThread = (who: string, body: string) => world.write(who, body, {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
const change = async (over: () => void) => {
  pass(1)
  over()
  await look()
}
const push = () => change(() => {
  world.pull!.head.sha = 'bbb'
  world.checks = 'running'
})
/** The message that asks while the checks run. */
const offered = async () => {
  await world.openPull()
  pass(1)
  return world.last().id
}
const approved = async () => {
  const id = await offered()
  expect(await world.sign()).toBeNull()
  pass(1)
  return id
}
/** What the owner hears once an approval has ended and it can be approved again. */
const over = (why: string, again = '') => expect.stringMatching(new RegExp(`^The owner’s approval no longer counts, because ${why}\\. ${again}It takes another one now\\.`))
const AGAIN = 'Please read it again\\. '
const lost = () => world.sent.filter(({body}) => body.startsWith('The owner’s approval no longer counts'))
const kept = () => world.rows('SELECT * FROM claude_signed')
/** What the page says of it. */
const onPage = async () => (await world.button().show(12))!.view.change
const since = async (act: () => Promise<unknown>) => {
  const before = world.sent.length
  await act()
  return world.sent.slice(before)
}

describe('while the checks run', () => {
  it('asks with all there is to see, and says that they run', async () => {
    world.screenshots = {'after.png': PNG}
    const said = await since(() => world.openPull())
    expect(said.map(({content}) => content.msgtype)).toEqual(['m.image', 'm.text'])
    expect(said[1].body).toMatch(/ready for review[^]*│ Dates show the weekday\.[^]*Not tested: A real iPhone[^]*Its checks are still running\. It needs the owner’s approval, because for now every change does\. The owner can approve it now with their fingerprint, and I’ll merge it once the checks pass: https:\/\/merge\.example\/12$/)
    expect(said[1].content['m.mentions']).toEqual({user_ids: [OWNER]})
  })

  it('no longer says that they run once it was merged elsewhere', async () => {
    await offered()
    Object.assign(world.pull!, MERGED)
    await look()
    expect(await onPage()).toMatchObject({commit: 'aaa', isRunning: false, isApproved: false})
  })

  it('shows on the page that they run, and then that it’s approved', async () => {
    await offered()
    expect(await onPage()).toMatchObject({isRunning: true, isApproved: false, problem: null})
    await world.sign()
    expect(await onPage()).toMatchObject({isRunning: true, isApproved: true})
    await push()
    expect(await onPage()).toMatchObject({commit: 'bbb', isRunning: true, isApproved: false})
    await world.finishChecks('success')
    expect(await onPage()).toMatchObject({isRunning: false, isApproved: false})
  })

  it('doesn’t ask about a draft, which its review can still change', async () => {
    const said = await since(() => world.openPull({draft: true}))
    expect(said).toEqual([])
    await change(() => { world.pull!.draft = false })
    expect(world.last().body).toContain('still running')
  })

  it('takes a check that was skipped, as for a draft, for one that’s still to come', async () => {
    world.checks = 'skipped'
    await world.openPull()
    expect(world.last().body).toContain('still running')
    await world.sign()
    await look()
    expect(world.merges).toEqual([])
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('goes by the check of the same commit before that, if there was one', async () => {
    await offered()
    world.otherRuns = [{id: 9, status: 'completed', conclusion: 'skipped', head_repository: {full_name: 'Stvad/achat'}, created_at: world.pull!.created_at, pull_requests: [{number: 12, base: {ref: 'main'}}]}]
    await world.finishChecks('success')
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('merges what’s approved once they pass, without a message in between', async () => {
    const id = await offered()
    expect(await since(() => world.sign())).toEqual([])
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toMatch(/The owner approved it with their passkey on iPhone\.[^]*as soon as they pass[^]*write something here/)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(said).toEqual([])
    expect(world.shown(id)).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\.$/)
    expect(kept()).toEqual([])
  })

  it('otherwise says in the same message that they passed, and can be approved then', async () => {
    const id = await offered()
    expect(await since(() => world.finishChecks('success'))).toEqual([])
    expect(world.shown(id)).toMatch(/The checks passed\. It needs the owner’s approval/)
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('merges at once if they have passed by the time it’s approved', async () => {
    await offered()
    world.checks = 'success'
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('merges with the hourly check if GitHub’s call never comes', async () => {
    await approved()
    world.checks = 'success'
    await world.checkUp()
    expect(world.merges).toHaveLength(1)
  })

  it('asks again only once for the same, however often it looks', async () => {
    await offered()
    expect(await since(async () => { await look(); await look() })).toEqual([])
  })

  it.each([
    ['only the computer can merge it', () => { world.files = [{filename: '.github/CODEOWNERS', additions: 1, deletions: 0}] }],
    ['there’s no page to approve it on', () => { world.env.MERGE_PAGE = undefined }],
  ])('doesn’t ask when %s', async (_, prepare) => {
    prepare()
    await world.openPull()
    expect(world.last().body).toContain('I’ll say what changed when its checks are done')
    world.env.MERGE_PAGE = PAGE
    expect(await onPage()).toBeNull()
  })

  it('takes no signature for what the chat hasn’t asked about', async () => {
    const page = await offered().then(() => world.openPage())
    world.rows('UPDATE claude_proposals SET offer_id = NULL RETURNING *')
    expect(await world.sign(page!)).toContain('checks are running again')
    expect([kept(), await onPage()]).toEqual([[], null])
  })

  describe('doesn’t ask while something from the thread may still change it', () => {
    const isAsking = () => world.last().body.includes('still running')

    it('because it came after the commit, though the session has it', async () => {
      await world.openPull({draft: true})
      pass(1)
      await writeInThread(OWNER, 'in bold, too')
      await world.session({seen: 1})
      await change(() => { world.pull!.draft = false })
      expect(world.last().body).toContain('when its checks are done')
      await world.finishChecks('success')
      expect(world.last().body).toContain('The checks passed')
    })

    it('because the session hasn’t got it yet', async () => {
      await writeInThread(OWNER, 'in bold, too')
      pass(1)
      await world.openPull()
      expect(isAsking()).toBe(false)
      await world.session({seen: 1})
      await look()
      expect(isAsking()).toBe(true)
    })

  })

  it('doesn’t ask while something is being repaired, so that each try isn’t one more message', async () => {
    await offered()
    await world.finishChecks('failure')
    const said = await since(async () => {
      for (const sha of ['bbb', 'ccc', 'ddd']) {
        await world.session({seen: 100})
        await change(() => Object.assign(world, {checks: 'running', pull: {...world.pull!, head: {...world.pull!.head, sha}}}))
        await change(() => { world.checks = 'failure' })
      }
    })
    expect(said.map(({body}) => body)).toEqual([expect.stringContaining('can’t go in')])
    // The thread was told that it can't, so that's put right in a new one.
    await change(() => Object.assign(world, {checks: 'success', pull: {...world.pull!, head: {...world.pull!.head, sha: 'eee'}}}))
    expect(world.last().body).toContain('The checks passed')
    expect(await since(() => change(() => Object.assign(world, {checks: 'running', pull: {...world.pull!, head: {...world.pull!.head, sha: 'fff'}}})))).toEqual([])
    expect(world.shown(world.last().id)).toContain('still running')
  })

  it('says only quietly that there’s a pull request when it doesn’t ask yet', async () => {
    world.files = [{filename: '.github/CODEOWNERS', additions: 1, deletions: 0}]
    await world.openPull()
    expect(world.last()).toMatchObject({body: expect.stringContaining('There’s a pull request'), content: {msgtype: 'm.notice', 'm.mentions': {}}})
  })

  it('doesn’t ask about one that no longer goes into the main branch', async () => {
    await world.openPull({draft: true})
    const said = await since(() => change(() => Object.assign(world.pull!, {draft: false, base: {ref: 'old-app'}})))
    expect(said.map(({body}) => body).join()).not.toContain('approval')
  })

  it('says in the message that it’s merged', async () => {
    const id = await approved()
    await world.finishChecks('success')
    expect(world.shown(id)).toMatch(/│ Dates show the weekday\.[^]*\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
    expect(world.shown(id)).not.toContain('still running')
  })

  it('says in the message only the title of what was merged if that was something else', async () => {
    const id = await offered()
    await change(() => Object.assign(world.pull!, {...MERGED, head: {...world.pull!.head, sha: 'bbb'}}))
    expect(world.shown(id)).toMatch(/^It’s merged\.\n│ Show the weekday\n\nhttps:\S+$/)
    expect(world.rung).toEqual([{key: '🔀', whose: undefined}])
  })

  it('asks anew when its message was deleted', async () => {
    const id = await offered()
    world.events.get(id)!.content = {}
    await look()
    expect(world.last().id).not.toBe(id)
    expect(world.last().body).toContain('still running')
  })

  it('doesn’t say again what was in its message once that was deleted', async () => {
    const id = await offered()
    await world.finishChecks('success') // an edit, which its server may go on showing
    world.events.get(id)!.content = {}
    await push()
    expect(world.shown(id)).toMatch(/^Not ready for review right now: it has changed since\./)
    expect(world.shown(id)).not.toContain('│')
  })

  it('asks anew though what its message said can’t be read', async () => {
    const id = await offered()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      (decodeURIComponent(url).endsWith(`/event/${id}`) ? new Response('{}', {status: 500}) : world.fakeFetch(url, init)))
    await push()
    expect(world.shown(id)).toMatch(/^Not ready for review right now/)
    vi.stubGlobal('fetch', world.fakeFetch)
    await look()
    expect(world.shown(id)).toContain('still running')
  })

  it('doesn’t ask again when they run once more after they passed, but can be approved', async () => {
    const id = await offered()
    await world.finishChecks('success')
    expect(await since(() => change(() => { world.checks = 'running' }))).toEqual([])
    expect(world.shown(id)).toContain('The checks passed')
    expect(await since(() => world.sign())).toEqual([])
    expect(world.shown(id)).toContain('The owner approved it')
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('no longer asks in that message if it turns out that nobody can approve it', async () => {
    const id = await offered()
    world.onPage = []
    const said = await since(() => world.finishChecks('success'))
    expect(world.shown(id)).toMatch(/^The pull request can’t be approved yet\./)
    expect(said).toMatchObject([{body: expect.stringContaining('can’t be approved any more'), content: {'m.mentions': {user_ids: [OWNER]}}}])
  })

  it('doesn’t ask for a plain request of the owner’s that merges by itself', async () => {
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    await world.openPull()
    expect(world.last().body).toContain('when its checks are done')
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('doesn’t ask about a pull request that nobody here asked for', async () => {
    expect(await since(() => world.openPull({number: 20, head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}))).toEqual([])
  })
})

it('merges nothing for a device that was removed meanwhile', async () => {
  await world.openPull()
  await world.sign(undefined, 'Mac')
  const id = await approved()
  world.rows("DELETE FROM merge_passkeys WHERE name = 'iPhone' RETURNING id")
  await look()
  expect(world.shown(id)).toContain('It needs the owner’s approval')
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
})

describe('an early approval no longer counts', () => {
  it('when something is pushed, and the owner hears once that it takes another', async () => {
    const id = await approved()
    const old = {pull: 12, sha: 'aaa', changes: '', words: ''}
    const said = await since(push)
    expect(said.map(({body}) => body)).toEqual([over('it has changed since', AGAIN)])
    expect(said[0].content['m.mentions']).toEqual({user_ids: [OWNER]})
    expect(world.shown(id)).toContain('still running')
    await world.finishChecks('success')
    expect(await world.sign(old)).toContain('has changed since')
    expect(world.merges).toEqual([])
    await world.sign()
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it.each([
    ['its description', () => { world.pull!.body = '## What changed\nSomething else.' }],
    ['what merging it does', () => { world.files = [...world.files, {filename: 'src/app/more.ts', additions: 1, deletions: 0}] }],
  ])('when %s changes', async (_, act) => {
    await approved()
    const said = await since(() => change(act))
    expect(said.map(({body}) => body)).toEqual([over('its description or what merging it does has changed', AGAIN)])
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('when the checks fail, which is said once they pass later', async () => {
    const id = await approved()
    expect(await since(async () => { await world.finishChecks('failure'); await look() })).toEqual([])
    expect(world.shown(id)).toMatch(/^Not ready for review right now: I’m having this looked into, because its checks failed\./)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said.map(({body}) => body)).toEqual([over('its checks failed')])
    expect(world.shown(id)).toContain('The checks passed')
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('when it was a draft in between, until it’s given again', async () => {
    const id = await approved()
    await change(() => { world.pull!.draft = true })
    await change(() => { world.pull!.draft = false })
    expect(lost().map(({body}) => body)).toEqual([over('it’s a draft again')])
    expect(world.shown(id)).toContain('still running')
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    world.checks = 'running'
    await world.sign()
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('when it doesn’t fit with the main branch any more', async () => {
    await approved()
    expect(await since(() => change(() => { world.hasConflict = true }))).toEqual([])
    // It may still be brought up to date, so nobody is asked before the checks have passed.
    expect(await since(() => change(() => { world.hasConflict = false }))).toEqual([])
    const said = await since(() => world.finishChecks('success'))
    expect(said.map(({body}) => body)).toEqual([over('it doesn’t fit with other changes made since')])
    expect(world.merges).toEqual([])
  })

  it('when it’s a draft again', async () => {
    await approved()
    expect(await since(() => change(() => { world.pull!.draft = true }))).toEqual([])
    world.pull!.draft = false
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('when it was closed in between', async () => {
    await approved()
    await change(() => { world.pull!.state = 'closed' })
    await change(() => { world.pull!.state = 'open' })
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('when nobody can approve it any more, which the owner hears', async () => {
    await approved()
    const said = await since(async () => { await change(() => { world.onPage = [] }); await world.finishChecks('success') })
    expect(said).toMatchObject([{body: expect.stringContaining('can’t be approved any more'), content: {'m.mentions': {user_ids: [OWNER]}}}])
    world.onPage = null
    expect((await since(look)).map(({body}) => body)).toEqual([over('the button can no longer merge it')])
  })

  it('when the message that asked is deleted', async () => {
    const id = await approved()
    world.events.get(id)!.content = {}
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said.map(({body}) => body)).toEqual([expect.stringMatching(/^The pull request is ready[^]*The checks passed\. It needs the owner’s approval, because the last approval no longer counts, since my message was deleted, and because/)])
  })

  it.each(['open', 'closed'])('when its session opens another pull request for the same, which is %s when we first see it', async state => {
    const id = await approved()
    world.others = [{...world.pull!, number: 12}]
    const said = await since(() => world.openPull({number: 14, state, head: {...world.pull!.head, sha: 'bbb'}}))
    if (state === 'open') expect(said.map(({body}) => body)).toEqual([expect.stringContaining('the last approval no longer counts, since there’s a newer pull request for this')])
    else expect(said).toMatchObject([{body: expect.stringContaining('closed without merging'), content: {'m.mentions': {user_ids: [OWNER]}}}])
    expect(world.shown(id)).toContain('no longer counts')
  })

  const inThread = {'m.relates_to': {rel_type: 'm.thread', get event_id() { return thread }}}
  it.each<[string, () => unknown]>([
    ['somebody who may not ask', () => writeInThread(ADMIN, 'wait')],
    ['a friend', () => writeInThread(FRIEND, 'wait')],
    ['a voice message', () => world.put(OWNER, {msgtype: 'm.audio', body: 'voice.ogg', ...inThread})],
    ['an answer to somebody else', () => world.put(OWNER, {msgtype: 'm.text', body: 'no, wait', 'm.relates_to': {...inThread['m.relates_to'], 'm.in_reply_to': {event_id: world.put(FRIEND, {msgtype: 'm.text', body: 'nice'})}}})],
    ['an answer outside of the thread', () => world.put(ADMIN, {msgtype: 'm.text', body: 'no, wait', 'm.relates_to': {'m.in_reply_to': {event_id: world.last().id}}})],
    ['an edit of the request', () => world.put(OWNER, {msgtype: 'm.text', body: '* no', 'm.new_content': {msgtype: 'm.text', body: 'no'}, 'm.relates_to': {rel_type: 'm.replace', event_id: thread}})],
  ])('when it’s followed by %s, whether or not we heard of that', async (_, act) => {
    await approved()
    await act()
    pass(1)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said.map(({body}) => body)).toEqual([over('something was written here since')])
  })

  it('when an answer to it from before is edited into an objection', async () => {
    const id = await offered()
    const answer = world.put(ADMIN, {msgtype: 'm.text', body: 'nice', 'm.relates_to': {'m.in_reply_to': {event_id: id}}})
    const next = world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': {'m.in_reply_to': {event_id: answer}}})
    await world.sign()
    world.put(FRIEND, {msgtype: 'm.text', body: '* wait', 'm.new_content': {msgtype: 'm.text', body: 'wait'}, 'm.relates_to': {rel_type: 'm.replace', event_id: next}})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('not for answers that lead in a circle', async () => {
    await approved()
    const one = world.put(FRIEND, {msgtype: 'm.text', body: 'a'})
    const other = world.put(FRIEND, {msgtype: 'm.text', body: 'b', 'm.relates_to': {'m.in_reply_to': {event_id: one}}})
    world.events.get(one)!.content = {msgtype: 'm.text', body: 'a', 'm.relates_to': {'m.in_reply_to': {event_id: other}}}
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('not for what’s written elsewhere in the room', async () => {
    await approved()
    const elsewhere = world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'})
    world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': {rel_type: 'm.thread', event_id: elsewhere}})
    world.put(FRIEND, {msgtype: 'm.text', body: '* lunch', 'm.new_content': {msgtype: 'm.text', body: 'lunch'}, 'm.relates_to': {rel_type: 'm.replace', event_id: elsewhere}})
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('not for what Claude or the session says there', async () => {
    await approved()
    await world.session({doing: 'Waiting for the checks'})
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('and never counts for anything but what it was kept for', async () => {
    await approved()
    world.rows("UPDATE claude_signed SET about = 'another' RETURNING *")
    expect(await onPage()).toMatchObject({isApproved: false})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('also when more was said in the room since than we read', async () => {
    await approved()
    for (let count = 0; count < 600; count++) world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it.each(['wait, not on Sundays', 'stop'])('when somebody writes “%s” after it', async words => {
    await approved()
    await writeInThread(OWNER, words)
    pass(1)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said.map(({body}) => body)).toEqual([over('something was written here since')])
  })

  it('but one given after that does', async () => {
    await approved()
    await writeInThread(OWNER, 'is that in bold?')
    pass(1)
    await world.sign()
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })
})

describe('an early approval that ended stays ended', () => {
  it.each([['telling so', 'The owner’s approval no longer'], ['editing the message', 'm.replace']])('though %s fails at first', async (_, words) => {
    const id = await approved()
    let isFirst = true
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (!isFirst || !String(init?.body).includes(words)) return world.fakeFetch(url, init)
      isFirst = false
      return Promise.reject(new Error('away'))
    })
    await world.finishChecks('failure')
    world.checks = 'success'
    await world.nextMinute()
    await look()
    await world.nextMinute()
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('The checks passed. It needs')
    expect(lost()).toHaveLength(1)
  })

  it('though it was closed, nobody could be told, and it’s open again', async () => {
    await approved()
    world.refusesMessages = 1
    await change(() => { world.pull!.state = 'closed' })
    world.pull!.state = 'open'
    world.checks = 'success'
    await look()
    expect(world.merges).toEqual([])
  })

  /** Has `act` happen in the middle of whatever comes next, at its first call that `when` picks. */
  const during = (when: (url: string, init?: RequestInit) => boolean, act: () => Promise<unknown>) => {
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const isNow = isFirst && when(url, init)
      if (isNow) isFirst = false
      const response = await world.fakeFetch(url, init)
      if (isNow) await act()
      return response
    })
  }

  it('when a look that began before that wants to say that there is one', async () => {
    const id = await offered()
    let isKept = false
    during((url, init) => (isKept ||= url.includes('/messages?')) && String(init?.body).includes('The owner approved it'), () => world.finishChecks('failure'))
    await world.sign()
    expect(world.shown(id)).toMatch(/^Not ready for review right now/)
    expect(kept()).toEqual([])
  })

  it('when it was still being looked at', async () => {
    await offered()
    during(url => url.includes('check.yml/runs'), async () => {
      await world.finishChecks('failure')
      world.checks = 'success'
    })
    expect(await world.sign()).toContain('has changed since')
    await look()
    expect(world.merges).toEqual([])
    expect(kept()).toEqual([])
  })

  it.each([
    ['while we ask GitHub', (url: string) => url.includes('check.yml/runs')],
    ['while we read the room', (url: string) => url.includes('/messages?')],
  ])('also when the checks have passed, and it ends %s', async (_, when) => {
    const id = await approved()
    world.checks = 'success'
    during(when, async () => {
      world.pull!.draft = true
      await look()
      world.pull!.draft = false
    })
    await look()
    await world.nextMinute()
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('The checks passed. It needs')
    expect(lost()).toHaveLength(1)
  })

  // Whoever runs the homeserver can hold its answer for as long as a request may take.
  it.each<[string, () => void]>([
    ['the device is removed', () => void world.rows('DELETE FROM merge_passkeys RETURNING id')],
    ['the main branch moves, so that merging does something else', () => Object.assign(world, {main: 'main-1', files: [{filename: 'worker/index.ts', additions: 1, deletions: 0}]})],
  ])('also when %s while we read the room', async (_, happens) => {
    const id = await approved()
    world.checks = 'success'
    during(url => url.includes('/messages?'), async () => happens())
    await look()
    expect([world.merges, world.titles]).toEqual([[], []])
    for (let minute = 0; minute < 3; minute++) await world.nextMinute()
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('The checks passed. It needs the owner’s approval')
  })

  it.each([['has said so', 0], ['couldn’t say so yet', 1]])('also when somebody objects right before it’s merged, and another look %s', async (_, refused) => {
    await approved()
    world.checks = 'success'
    let hasRead = false
    during(url => (hasRead ||= url.includes('/messages?')) && url.endsWith('/pulls/12'), async () => {
      world.put(FRIEND, {msgtype: 'm.text', body: 'wait', ...{'m.relates_to': {rel_type: 'm.thread', event_id: thread}}})
      world.refusesMessages = refused
      await look()
    })
    await look()
    for (let minute = 0; minute < 3; minute++) await world.nextMinute()
    expect(world.merges).toEqual([])
    expect(lost()).toHaveLength(1)
  })

  it('and what’s written while it’s being signed counts as written after it', async () => {
    await offered()
    during(url => url.includes('check.yml/runs'), () => writeInThread(FRIEND, 'wait'))
    await world.sign()
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('nor merges for a device that’s removed while it signs, once the checks have passed', async () => {
    await offered()
    world.checks = 'success'
    const page = (await world.openPage())!
    during(url => url.includes('/messages?'), async () => void world.rows('DELETE FROM merge_passkeys RETURNING id'))
    expect(await world.sign(page)).not.toBeNull()
    expect([world.merges, world.titles]).toEqual([[], []])
  })

  it('and a device that’s removed while it signs doesn’t take the place of another one’s', async () => {
    await approved()
    const page = (await world.openPage())!
    during(url => url.includes('/messages?'), async () => void world.rows("DELETE FROM merge_passkeys WHERE name = 'Mac' RETURNING id"))
    expect(await world.sign(page, 'Mac')).not.toBeNull()
    expect(kept()).toMatchObject([{passkey: 'id-iPhone'}])
  })

  it('without taking the next one along when a look is slow to say so', async () => {
    const id = await approved()
    during((_, init) => String(init?.body).includes('m.replace'), async () => {
      await look()
      await world.sign()
    })
    await push()
    expect(kept()).toHaveLength(1)
    await world.nextMinute() // the slow one may have written over what the message said
    expect(world.shown(id)).toContain('The owner approved it')
    expect(lost().length).toBeLessThanOrEqual(1)
    await world.finishChecks('success')
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('and one that comes while it ends is refused', async () => {
    await approved()
    const page = (await world.openPage())!
    let answer: string | null = null
    during((_, init) => String(init?.body).includes('Not ready for review right now'), async () => {
      world.checks = 'running'
      answer = await world.sign(page)
    })
    await world.finishChecks('failure')
    expect(answer).not.toBeNull()
    expect(kept()).toEqual([])
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })
})

it('keeps an approval though something fails right after', async () => {
  const id = await offered()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes('m.replace') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
  expect(await since(async () => expect(await world.sign()).toBeNull())).toEqual([])
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.nextMinute()
  expect(world.shown(id)).toContain('The owner approved it')
  await world.finishChecks('success')
  expect(world.merges).toHaveLength(1)
})

describe('reads what was written since', () => {
  it.each([['ahead', 60], ['behind', -60]])('though the clock of who wrote it is %s', async (_, minutes) => {
    await approved()
    for (let count = 0; count < 150; count++) world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'})
    world.ahead[FRIEND] = minutes * 60_000
    await writeInThread(FRIEND, 'wait')
    for (let count = 0; count < 150; count++) world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('without asking for more than we may, however much is answered and edited there', async () => {
    await approved()
    const earlier = Array.from({length: 40}, (_, n) => world.put(FRIEND, {msgtype: 'm.text', body: `idea ${n}`}))
    for (const id of earlier) world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': {'m.in_reply_to': {event_id: id}}})
    let asked = 0
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (asked++, world.fakeFetch(url, init)))
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
    expect(asked).toBeLessThan(40)
  })

  it('or takes it for objected to, if that’s about too many older ones to look up', async () => {
    const old = Array.from({length: 40}, (_, n) => world.put(FRIEND, {msgtype: 'm.text', body: `idea ${n}`}))
    for (let count = 0; count < 100; count++) world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'})
    await approved()
    for (const id of old) world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': {'m.in_reply_to': {event_id: id}}})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })
})

it('says what it should in the end, though it was cut off before it could', async () => {
  const id = await offered()
  // Nothing after this in the same call gets through either, as when the Worker is stopped.
  let isCut = false
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    isCut ||= String(init?.body).includes('m.replace')
    return isCut ? Promise.reject(new Error('stopped')) : world.fakeFetch(url, init)
  })
  await world.finishChecks('success')
  vi.stubGlobal('fetch', world.fakeFetch)
  world.rows('UPDATE claude_proposals SET look_at = NULL RETURNING *')
  await look()
  expect(world.shown(id)).toContain('The checks passed')
})

it('looks again when the homeserver doesn’t show what was there before', async () => {
  await approved()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/messages?') ? Promise.resolve(Response.json({chunk: []})) : world.fakeFetch(url, init)))
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.nextMinute()
  expect(world.merges).toHaveLength(1)
})

it('doesn’t merge a description that changes in the last moment', async () => {
  await approved()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.endsWith('/merges')) world.pull!.body = '## What changed\nSomething else.'
    return world.fakeFetch(url, init)
  })
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
})

it.each([
  ['fails', () => Promise.reject(new Error('away'))], ['doesn’t answer', () => new Promise<Response>(() => {})],
])('needs no homeserver to merge once the checks have passed, also when that %s', async (_, answer) => {
  await offered()
  world.checks = 'success'
  const page = (await world.openPage())!
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/messages?') ? answer() : world.fakeFetch(url, init)))
  expect(await world.sign(page)).toBeNull()
  expect(world.merges).toHaveLength(1)
})

it('keeps nothing while they run if the homeserver doesn’t show the room', async () => {
  await offered()
  const page = (await world.openPage())!
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/messages?') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
  await expect(world.sign(page)).rejects.toThrow('room')
  expect(kept()).toEqual([])
})

// A version before this one could have ended that message, if somebody went back to it for a while.
it('goes by no approval that was given on another message', async () => {
  await approved()
  world.rows("UPDATE claude_signed SET message_id = '$another' RETURNING *")
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
})

describe('a message from a version that asked for a ✅, or for the fingerprint at another address, is said anew', () => {
  /** As that version noted it. */
  const from = (outcome: string) => {
    const [{reported}] = world.rows('SELECT reported FROM claude_proposals') as {reported: string}[]
    world.rows(`UPDATE claude_proposals SET reported = '${reported.replace(/page-\w+$/, outcome)}' RETURNING *`)
  }
  /** What the new version's migration does to that one's tables. */
  const move = async () => {
    const sql = readFileSync('worker/migrations/0013_merge_page.sql', 'utf8').replaceAll(/^--.*$/gm, '').replace('unixepoch() * 1000', String(Date.now()))
    for (const statement of sql.split(';').filter(one => one.trim())) await world.env.DB.prepare(statement).run()
  }

  it.each(['passed', 'look', 'passkey-passed'])('when the checks had passed (%s)', async outcome => {
    world.checks = 'success'
    await world.openPull()
    const {id} = world.last()
    from(outcome)
    const said = await since(async () => { await look(); await look() })
    expect(said).toEqual([])
    expect(world.said.at(-1)).toEqual({id, text: expect.stringContaining('It needs the owner’s approval')})
  })

  it.each(['running', 'passkey-running'])('in its place while they run (%s)', async outcome => {
    const id = await offered()
    from(outcome)
    const edits = world.said.length
    expect(await since(look)).toEqual([])
    expect(world.said.slice(edits)).toEqual([{id, text: expect.stringContaining('The owner can approve it now')}])
  })

  it('by itself, within a quarter of an hour of the move, which also takes back every link that lets a device in', async () => {
    await offered()
    from('passkey-running')
    world.rows("INSERT INTO merge_invitations VALUES ('hash', 9e15) RETURNING *")
    await move()
    expect(world.rows('SELECT * FROM merge_invitations')).toEqual([])
    const edits = world.said.length
    for (let minute = 0; minute < 15; minute++) await world.nextMinute()
    expect(world.said.slice(edits)).toHaveLength(1)
  })

  it.each(['running', 'success'])('and the owner hears of it, if they had approved it with a passkey of the other address (%s)', async checks => {
    const id = await approved()
    from('passkey-approved')
    await move()
    const said = await since(() => (checks === 'running' ? look() : world.finishChecks('success')))
    expect(world.said.map(({text}) => text)).toContainEqual(expect.stringContaining('Not ready for review right now: the page for merging is at another address now.'))
    expect(world.shown(id)).toContain(`${PAGE}12`)
    expect(said.map(({body}) => body)).toEqual([over('the device that approved it was removed')])
    expect([world.merges, kept()]).toEqual([[], []])
  })
})

it('can be merged on the page if GitHub didn’t answer when the checks passed', async () => {
  await approved()
  world.mergeAnswers = [502]
  await world.finishChecks('success')
  expect(world.merges).toEqual([])
  expect(await onPage()).toMatchObject({isRunning: false, isApproved: false})
  expect(await world.sign()).toBeNull()
  expect(world.merges).toHaveLength(1)
})

it('says once who approved it when another device signs at the moment it’s merged', async () => {
  await approved()
  world.checks = 'success'
  const page = (await world.openPage())!
  let [hasLooked, isFirst] = [false, true]
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await world.fakeFetch(url, init)
    hasLooked ||= init?.method === 'DELETE' // what merging it changes
    if (isFirst && hasLooked && url.endsWith('/pulls/12')) {
      isFirst = false
      await look()
    }
    return response
  })
  await world.sign(page, 'Mac')
  expect(world.sent.filter(({id}) => /It’s merged\. The owner approved it with their passkey on iPhone\.$/.test(world.shown(id)))).toHaveLength(1)
})

describe('that nobody objected', () => {
  it('isn’t taken for granted when the homeserver doesn’t answer', async () => {
    await approved()
    world.homeserverError = 502
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    world.homeserverError = null
    await world.nextMinute()
    expect(world.merges).toHaveLength(1)
  })
})

it('tries once more when GitHub refuses, then says so and asks again', async () => {
  const id = await approved()
  world.mergeAnswers = [405, 405]
  const said = await since(() => world.finishChecks('success'))
  expect(said.map(({body}) => body)).toEqual([over('GitHub refused')])
  expect(world.shown(id)).toContain('The checks passed')
  await look()
  expect(world.merges).toEqual([])
  await world.sign()
  expect(world.merges).toHaveLength(1)
})

it('merges when GitHub refuses only the first time', async () => {
  await approved()
  world.mergeAnswers = [405]
  await world.finishChecks('success')
  expect(world.merges).toHaveLength(1)
})

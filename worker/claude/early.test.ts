// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {RESULT} from './results'
import {ADMIN, createWorld, FRIEND, MERGED, OWNER, PNG, type World} from './world.testing'

// A ✅ while the checks still run: it merges once they pass, and only what it was put on.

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
/** As the homeserver keeps a reaction that was taken back. */
const takeBack = (id: string) => { world.events.get(id)!.content = {} }
const change = async (over: () => void) => {
  pass(1)
  over()
  await look()
}
const push = () => change(() => {
  world.pull!.head.sha = 'bbb'
  world.checks = 'running'
})
/** The message that asks for a ✅ while the checks run. */
const offered = async () => {
  await world.openPull()
  pass(1)
  return world.last().id
}
const approved = async (who = OWNER) => {
  const id = await offered()
  const {id: tick} = await world.react(who, id)
  pass(1)
  return {id, tick}
}
const since = async (act: () => Promise<unknown>) => {
  const before = world.sent.length
  await act()
  return world.sent.slice(before)
}

describe('while the checks run', () => {
  it('asks for a ✅ with all there is to see, and says that they run', async () => {
    world.screenshots = {'after.png': PNG}
    const said = await since(() => world.openPull())
    expect(said.map(({content}) => content.msgtype)).toEqual(['m.image', 'm.text'])
    expect(said[1].body).toMatch(/ready for review[^]*│ Dates show the weekday\.[^]*Not tested: A real iPhone[^]*Its checks are still running, but an admin can put a ✅ on this message already, and I’ll merge it as soon as they pass/)
    expect(said[1].content['m.mentions']).toEqual({user_ids: [OWNER, ADMIN]})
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
    await world.react(OWNER, world.last().id)
    await look()
    expect(world.merges).toEqual([])
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('goes by the check of the same commit before that, if there was one', async () => {
    const id = await offered()
    world.otherRuns = [{id: 9, status: 'completed', conclusion: 'skipped', head_repository: {full_name: 'Stvad/achat'}, created_at: world.pull!.created_at, pull_requests: [{number: 12, base: {ref: 'main'}}]}]
    await world.finishChecks('success')
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('merges on a ✅ once they pass, without a message in between', async () => {
    const id = await offered()
    expect(await since(() => world.react(ADMIN, id))).toEqual([])
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toMatch(/There’s a ✅[^]*as soon as they pass[^]*take the ✅ back/)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(said.map(({body}) => body)).toEqual([expect.stringMatching(/^Merged\./)])
    expect(world.rows('SELECT * FROM claude_approvals')).toEqual([])
  })

  it('without a ✅ says in the same message that they passed, and takes one then', async () => {
    const id = await offered()
    expect(await since(() => world.finishChecks('success'))).toEqual([])
    expect(world.shown(id)).toMatch(/The checks passed\. It waits for an admin to put a ✅/)
    await world.react(ADMIN, id)
    expect(world.merges).toHaveLength(1)
  })

  it('merges at once if they passed before the ✅ was dealt with', async () => {
    const id = await offered()
    world.checks = 'success'
    await world.react(OWNER, id)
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

  it('doesn’t ask when no ✅ could merge it', async () => {
    world.files = [{filename: 'worker/index.ts', additions: 1, deletions: 0}]
    await world.openPull()
    expect(world.last().body).toContain('I’ll say what changed when its checks are done')
    expect(world.last().content[RESULT]).toBeUndefined()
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
    expect(said.filter(({body}) => body.includes('✅'))).toEqual([])
    expect(said.filter(({body}) => body.includes('can’t go in'))).toHaveLength(1)
    await change(() => Object.assign(world, {checks: 'success', pull: {...world.pull!, head: {...world.pull!.head, sha: 'eee'}}}))
    expect(world.last().body).toContain('The checks passed')
    await change(() => Object.assign(world, {checks: 'running', pull: {...world.pull!, head: {...world.pull!.head, sha: 'fff'}}}))
    expect(world.last().body).toContain('still running')
  })

  it('says only quietly that there’s a pull request when it doesn’t ask yet', async () => {
    world.files = [{filename: 'worker/index.ts', additions: 1, deletions: 0}]
    await world.openPull()
    expect(world.last()).toMatchObject({body: expect.stringContaining('There’s a pull request'), content: {msgtype: 'm.notice', 'm.mentions': {}}})
  })

  it('doesn’t ask about one that no longer goes into the main branch', async () => {
    await world.openPull({draft: true})
    const said = await since(() => change(() => Object.assign(world.pull!, {draft: false, base: {ref: 'old-app'}})))
    expect(said.map(({body}) => body).join()).not.toContain('✅')
  })

  it('leaves the button for the fingerprint until they have passed', async () => {
    const found = () => (world.rows('SELECT found FROM claude_proposals')[0] as {found: string | null}).found
    await offered()
    expect(found()).toBeNull()
    await world.finishChecks('success')
    expect(found()).not.toBeNull()
  })

  it('says in the message that it’s merged', async () => {
    const {id} = await approved()
    await world.finishChecks('success')
    expect(world.shown(id)).toMatch(/│ Dates show the weekday\.[^]*\n\nIt’s merged\.$/)
    expect(world.shown(id)).not.toContain('still running')
  })

  it('doesn’t say in the message that it’s merged if that was something else', async () => {
    const id = await offered()
    await change(() => Object.assign(world.pull!, {...MERGED, head: {...world.pull!.head, sha: 'bbb'}}))
    expect(world.shown(id)).toMatch(/^This no longer counts, because it has changed since, and that was merged\.\n│ Show the weekday\n[^]*\n\nhttps:\S+$/)
    expect(world.last().body).toMatch(/^Merged\./)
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
    expect(world.shown(id)).toMatch(/^This no longer counts/)
    expect(world.shown(id)).not.toContain('│')
  })

  it('asks anew though what its message said can’t be read', async () => {
    const id = await offered()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      (decodeURIComponent(url).endsWith(`/event/${id}`) ? new Response('{}', {status: 500}) : world.fakeFetch(url, init)))
    await push()
    expect(world.shown(id)).toMatch(/^This no longer counts/)
    expect(world.last().id).not.toBe(id)
    expect(world.last().body).toContain('still running')
  })

  it('takes no ✅ on its message once that was deleted, though its last edit is still there', async () => {
    const id = await offered()
    await world.finishChecks('success')
    world.events.get(id)!.content = {}
    await world.react(OWNER, id)
    expect(world.merges).toEqual([])
  })

  it('doesn’t ask again when they run once more after they passed, but takes a ✅', async () => {
    const id = await offered()
    await world.finishChecks('success')
    expect(await since(() => change(() => { world.checks = 'running' }))).toEqual([])
    expect(world.shown(id)).toContain('The checks passed')
    expect(await since(() => world.react(OWNER, id))).toEqual([])
    expect(world.shown(id)).toContain('There’s a ✅')
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('no longer asks in that message if it turns out that no ✅ can merge it', async () => {
    const id = await offered()
    world.onPage = []
    await world.finishChecks('success')
    expect(world.shown(id)).toContain('This no longer counts')
    expect(world.last().body).toContain('can’t be approved yet')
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

describe('who may approve', () => {
  it('is the same: not a friend', async () => {
    const id = await offered()
    await world.react(FRIEND, id)
    expect(world.last().body).toContain('Yours can’t merge it')
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('is the same: only the owner for the checks themselves', async () => {
    world.files = [{filename: 'scripts/check.mjs', additions: 1, deletions: 0}]
    const id = await offered()
    expect(world.shown(id)).toContain('but the owner can put a ✅')
    await world.react(ADMIN, id)
    expect(world.last().body).toContain('Only the owner’s')
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('counts by what they may do when it’s merged', async () => {
    await approved(ADMIN)
    world.env.CLAUDE_SETTINGS = world.env.CLAUDE_SETTINGS.replace(`"admins":["${ADMIN}"]`, '"admins":[]')
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })
})

describe('an early ✅ no longer counts', () => {
  const over = (why: string) => expect.stringMatching(new RegExp(`I haven’t merged it, because ${why}[^]*✅ no longer counts`))

  it('when something is pushed, and the chat says so and asks again', async () => {
    const {id} = await approved(ADMIN)
    const said = await since(push)
    expect(said.map(({body}) => body)).toEqual([over('it has changed since'), expect.stringContaining('still running')])
    expect(said[0].content['m.mentions']).toEqual({user_ids: [OWNER, ADMIN]})
    expect(world.shown(id)).toMatch(/^This no longer counts, because it has changed since[^]*\n│ Show the weekday[^]*\n\nhttps:\S+$/)
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    await world.react(ADMIN, said[1].id)
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it.each([
    ['its description', () => { world.pull!.body = '## What changed\nSomething else.' }],
    ['what merging it does', () => { world.files = [...world.files, {filename: 'src/app/more.ts', additions: 1, deletions: 0}] }],
  ])('when %s changes', async (_, act) => {
    await approved()
    const [first] = await since(() => change(act))
    expect(first.body).toEqual(over('its description or what merging it does has changed'))
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('when the checks fail, which is said once, also if they pass later', async () => {
    const {id} = await approved()
    const said = await since(async () => { await world.finishChecks('failure'); await look() })
    expect(said.filter(({body}) => body.includes('no longer counts')).map(({body}) => body)).toEqual([over('its checks failed')])
    expect(world.shown(id)).toContain('no longer counts')
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(world.last()).toMatchObject({body: expect.stringContaining('The checks passed')})
    expect(world.last().id).not.toBe(id)
    await world.react(OWNER, world.last().id)
    expect(world.merges).toHaveLength(1)
  })

  it('when it was a draft in between, until it’s given again on a new message', async () => {
    const {id} = await approved()
    await change(() => { world.pull!.draft = true })
    await change(() => { world.pull!.draft = false })
    const again = world.last()
    expect([again.id === id, again.body.includes('still running')]).toEqual([false, true])
    await world.react(OWNER, again.id)
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

  it('when it doesn’t fit with the main branch any more', async () => {
    await approved()
    const said = await since(() => change(() => { world.hasConflict = true }))
    expect(said[0].body).toEqual(over('it doesn’t fit with other changes made since'))
  })

  it('when it’s a draft again', async () => {
    await approved()
    const said = await since(() => change(() => { world.pull!.draft = true }))
    expect(said.map(({body}) => body)).toEqual([over('it’s a draft again')])
    await change(() => { world.pull!.draft = false })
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

  it('when no ✅ can merge it any more, which whoever gave it hears', async () => {
    await approved(ADMIN)
    const said = await since(() => change(() => { world.onPage = [] }))
    expect(said[0]).toMatchObject({body: over('a ✅ can no longer merge it'), content: {'m.mentions': {user_ids: [OWNER, ADMIN]}}})
  })

  it('when the message that it’s on is deleted', async () => {
    const {id} = await approved()
    world.events.get(id)!.content = {}
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said.map(({body}) => body)).toEqual([over('my message was deleted'), expect.stringContaining('The checks passed')])
  })

  it.each(['open', 'closed'])('when its session opens another pull request for the same, which is %s when we first see it', async state => {
    const {id} = await approved(ADMIN)
    world.others = [{...world.pull!, number: 12}]
    const said = await since(() => world.openPull({number: 14, state, head: {...world.pull!.head, sha: 'bbb'}}))
    expect(said[0].body).toEqual(over('there’s a newer pull request for this'))
    expect(world.shown(id)).toContain('no longer counts')
  })

  const inThread = {'m.relates_to': {rel_type: 'm.thread', get event_id() { return thread }}}
  it.each<[string, () => unknown]>([
    ['the admin who gave it, who may not ask', () => writeInThread(ADMIN, 'wait')],
    ['a friend', () => writeInThread(FRIEND, 'wait')],
    ['a voice message', () => world.put(OWNER, {msgtype: 'm.audio', body: 'voice.ogg', ...inThread})],
    ['an answer to somebody else', () => world.put(OWNER, {msgtype: 'm.text', body: 'no, wait', 'm.relates_to': {...inThread['m.relates_to'], 'm.in_reply_to': {event_id: world.put(FRIEND, {msgtype: 'm.text', body: 'nice'})}}})],
    ['an answer outside of the thread', () => world.put(ADMIN, {msgtype: 'm.text', body: 'no, wait', 'm.relates_to': {'m.in_reply_to': {event_id: world.last().id}}})],
    ['an edit of the request', () => world.put(OWNER, {msgtype: 'm.text', body: '* no', 'm.new_content': {msgtype: 'm.text', body: 'no'}, 'm.relates_to': {rel_type: 'm.replace', event_id: thread}})],
  ])('when it’s followed by %s, whether or not we heard of that', async (_, act) => {
    await approved(ADMIN)
    await act()
    pass(1)
    const said = await since(() => world.finishChecks('success'))
    expect(world.merges).toEqual([])
    expect(said[0].body).toEqual(over('something was written here since'))
  })

  it('when an answer to it from before is edited into an objection', async () => {
    const id = await offered()
    const answer = world.put(ADMIN, {msgtype: 'm.text', body: 'nice', 'm.relates_to': {'m.in_reply_to': {event_id: id}}})
    const next = world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': {'m.in_reply_to': {event_id: answer}}})
    await world.react(OWNER, id)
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
    world.rows("UPDATE claude_approvals SET about = 'another' RETURNING *")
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
    expect(said.map(({body}) => body)).toEqual([over('something was written here since'), expect.stringContaining('The checks passed')])
  })

  it('but a ✅ after that does', async () => {
    const {id} = await approved()
    await writeInThread(OWNER, 'is that in bold?')
    pass(1)
    await world.react(ADMIN, id)
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })
})

describe('an early ✅ that ended stays ended', () => {
  it.each([['telling so', 'I haven’t merged it'], ['editing the message', 'm.replace']])('though %s fails at first', async (_, words) => {
    const {id, tick} = await approved()
    let isFirst = true
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (!isFirst || !String(init?.body).includes(words)) return world.fakeFetch(url, init)
      isFirst = false
      return Promise.reject(new Error('away'))
    })
    await world.finishChecks('failure')
    world.checks = 'success'
    await world.nextMinute()
    await world.push(tick)
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('no longer counts')
    expect(world.bodies().filter(body => body.includes('I haven’t merged it'))).toHaveLength(1)
  })

  it('though it was closed, nobody could be told, and it’s open again', async () => {
    const {tick} = await approved()
    world.refusesMessages = 1
    await change(() => { world.pull!.state = 'closed' })
    world.pull!.state = 'open'
    world.checks = 'success'
    await look()
    await world.push(tick)
    expect(world.merges).toEqual([])
  })

  it('when it’s pushed again after an objection, before we looked', async () => {
    const {tick} = await approved(ADMIN)
    await writeInThread(OWNER, 'wait')
    world.checks = 'success'
    const said = await since(() => world.push(tick))
    expect(world.merges).toEqual([])
    expect(said[0].body).toMatch(/something was written here since/)
  })

  it('when it’s pushed again after a newer one was taken back', async () => {
    const {id, tick} = await approved(ADMIN)
    await writeInThread(OWNER, 'wait')
    pass(1)
    const {id: newer} = await world.react(OWNER, id)
    takeBack(newer)
    await world.finishChecks('success')
    await world.push(tick)
    expect(world.merges).toEqual([])
  })

  it('when a slow edit makes the message look right again', async () => {
    const {id, tick} = await approved()
    const {content} = world.events.get(id)!
    await world.finishChecks('failure')
    world.events.get(id)!.unsigned = undefined
    expect(content[RESULT]).toBeDefined()
    world.checks = 'success'
    await world.push(tick)
    await world.react(ADMIN, id)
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

  it('when a look that began before that wants to say that there’s a ✅', async () => {
    const id = await offered()
    during(url => url.includes('/messages?'), () => world.finishChecks('failure'))
    await world.react(OWNER, id)
    expect(world.shown(id)).toContain('no longer counts')
  })

  it('when it was still being looked at', async () => {
    const id = await offered()
    during(url => url.includes('check.yml/runs'), async () => {
      await world.finishChecks('failure')
      world.checks = 'success'
    })
    const said = await since(() => world.react(ADMIN, id))
    await look()
    expect(world.merges).toEqual([])
    expect(world.rows('SELECT * FROM claude_approvals')).toEqual([])
    expect(said.map(({body}) => body)).toContainEqual(expect.stringContaining('that message no longer counts'))
  })

  it.each([
    ['while we ask GitHub', (url: string) => url.includes('check.yml/runs')],
    ['while we read the room', (url: string) => url.includes('/messages?')],
  ])('also when the checks have passed, and it ends %s', async (_, when) => {
    const id = await offered()
    world.checks = 'success'
    during(when, async () => {
      world.pull!.draft = true
      await look()
      world.pull!.draft = false
    })
    await world.react(OWNER, id)
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('no longer counts')
  })

  it('without taking the next one along when a look is slow to say so', async () => {
    await approved()
    during((_, init) => String(init?.body).includes('m.replace'), async () => {
      await look()
      await world.react(ADMIN, world.last().id)
    })
    await push()
    expect(world.bodies().filter(body => body.includes('still running'))).toHaveLength(2)
    expect(world.shown(world.last().id)).toContain('There’s a ✅')
    await world.finishChecks('success')
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('and one that comes while it ends gets an answer', async () => {
    const {id} = await approved()
    const late = world.put(ADMIN, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && String(init?.body).includes('I haven’t merged it')) {
        isFirst = false
        world.checks = 'running'
        await world.push(late)
      }
      return world.fakeFetch(url, init)
    })
    await world.finishChecks('failure')
    expect(world.last().content['m.mentions']).toBeDefined()
    expect(world.sent.filter(({content}) => (content['m.mentions'] as {user_ids?: string[]}).user_ids?.includes(ADMIN)).length).toBeGreaterThan(1)
    expect(world.rows('SELECT * FROM claude_approvals')).toEqual([])
  })
})

it('keeps a ✅ though something fails right after, and doesn’t say sorry for it', async () => {
  const id = await offered()
  const {id: tick} = {id: world.put(OWNER, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')}
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes('m.replace') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
  expect(await since(async () => expect(await world.push(tick)).toBe(200))).toEqual([])
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.nextMinute()
  expect(world.shown(id)).toContain('There’s a ✅')
  await world.finishChecks('success')
  expect(world.merges).toHaveLength(1)
})

describe('finds a ✅ in the room', () => {
  it.each([['is ahead', 60], ['is behind', -60]])('though the clock of who gave it %s', async (_, minutes) => {
    const id = await offered()
    const tick = world.put(OWNER, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')
    world.events.get(tick)!.origin_server_ts += minutes * 60_000
    await world.push(tick)
    for (let count = 0; count < 150; count++) world.events.get(world.put(FRIEND, {msgtype: 'm.text', body: 'lunch?'}))!.origin_server_ts -= count === 140 ? 60 * 60_000 : 0
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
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

it('looks again when the homeserver doesn’t show the ✅ in the room yet', async () => {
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

describe('taking an early ✅ back', () => {
  it('keeps it from being merged, and the message asks again', async () => {
    const {id, tick} = await approved()
    takeBack(tick)
    expect(await since(() => world.finishChecks('success'))).toEqual([])
    expect(world.merges).toEqual([])
    expect(world.shown(id)).toContain('It waits for an admin to put a ✅')
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('doesn’t make an older one count that something was written after', async () => {
    const {id} = await approved()
    await writeInThread(OWNER, 'wait')
    pass(1)
    const {id: newer} = await world.react(ADMIN, id)
    takeBack(newer)
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
  })

  it('shows while they still run', async () => {
    const {id, tick} = await approved()
    takeBack(tick)
    await look()
    expect(world.shown(id)).toContain('an admin can put a ✅ on this message already')
  })

  it('leaves somebody else’s', async () => {
    const {id, tick} = await approved()
    await world.react(ADMIN, id)
    takeBack(tick)
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
  })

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
  const {id} = await approved()
  world.mergeAnswers = [405, 405]
  const said = await since(() => world.finishChecks('success'))
  expect(said.map(({body}) => body)).toEqual([expect.stringContaining('because GitHub refused'), expect.stringContaining('The checks passed')])
  expect(world.last().id).not.toBe(id)
  await look()
  expect(world.merges).toEqual([])
  await world.react(OWNER, world.last().id)
  expect(world.merges).toHaveLength(1)
})

it('merges when GitHub refuses only the first time', async () => {
  await approved()
  world.mergeAnswers = [405]
  await world.finishChecks('success')
  expect(world.merges).toHaveLength(1)
})

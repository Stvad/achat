// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {RESULT} from './results'
import {ADMIN, createWorld, FRIEND, OWNER, PNG, type World} from './world.testing'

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
const offered = async (over: object = {}) => {
  await world.openPull(over)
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
    expect(said[1].body).toMatch(/ready for review[^]*│ Dates show the weekday\.[^]*Not tested: A real iPhone[^]*Its checks are still running\. An admin can put a ✅ on this message already, and I’ll merge it as soon as they pass/)
    expect(said[1].content['m.mentions']).toEqual({user_ids: [OWNER, ADMIN]})
  })

  it('doesn’t ask about a draft, which its review can still change', async () => {
    const said = await since(() => world.openPull({draft: true}))
    expect(said).toEqual([])
    await change(() => { world.pull!.draft = false })
    expect(world.last().body).toContain('still running')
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

    it('but does if only achat wrote to the session', async () => {
      await world.openPull({draft: true, mergeable: false})
      expect(world.rows('SELECT * FROM claude_follow_ups WHERE from_achat')).toHaveLength(1)
      await change(() => Object.assign(world.pull!, {mergeable: true, draft: false}))
      expect(isAsking()).toBe(true)
    })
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

  it('doesn’t ask again when they run once more after they passed, and takes no ✅ meanwhile', async () => {
    const id = await offered()
    await world.finishChecks('success')
    expect(await since(() => change(() => { world.checks = 'running' }))).toEqual([])
    expect(world.shown(id)).toContain('The checks passed')
    await world.react(OWNER, id)
    expect(world.last().body).toContain('its checks haven’t passed')
    expect(world.rows('SELECT * FROM claude_approvals')).toEqual([])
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
    expect(world.shown(id)).toContain('The owner can put a ✅')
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
    expect(world.shown(id)).toMatch(/^This no longer counts, because it has changed since/)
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

  it('when the same commit is checked again after that, until it’s given again', async () => {
    const {id} = await approved()
    await world.finishChecks('failure')
    await change(() => { world.checks = 'running' })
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
    expect(world.shown(id)).toContain('An admin can put a ✅ on this message already')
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
  expect(said.map(({body}) => body)).toEqual([expect.stringContaining('GitHub didn’t let me'), expect.stringContaining('The checks passed')])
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

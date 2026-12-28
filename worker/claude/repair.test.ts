// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, PNG, SESSION, type World} from './world.testing'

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
const write = (text: string) => world.write(OWNER, text, {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
/** What the message about it says now. */
const shown = () => world.shown(world.sent.find(({body}) => body.startsWith('The pull request is ready for review'))!.id)
/** What comes after the first answer and the announcement. */
const since = () => world.sent.slice(2)

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await enter()
})
afterEach(() => vi.useRealTimers())

describe('while the session is there', () => {
  it('it hears of a conflict, and the message about it says so without a sound', async () => {
    await Promise.all([conflict(), look()])
    await look()
    expect(await news()).toEqual([expect.objectContaining({from: 'achat', text: expect.stringContaining('newest `main`')})])
    expect(since()).toEqual([])
    expect(shown()).toMatch(/^Not ready for review right now: I’m having this brought up to date, because the app has changed meanwhile\. This message says so/)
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
    expect(since()).toEqual([])
    expect(world.said.filter(({text}) => text.includes('brought up to date'))).toHaveLength(1)
  })

  it('its next failure is a new one', async () => {
    await world.finishChecks('failure')
    await world.session({seen: 1})
    pass(3)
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
    expect(world.briefs[1]).toMatchObject({request_id: world.briefs[0].request_id, request: '@Claude show the weekday', go_on: {pull_request: 12, now: expect.stringMatching(/Don’t start over.*newest `main`/)}})
    expect(shown()).toContain(`You can watch here: ${SESSION}`)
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
    expect(world.briefs.at(-1)).toMatchObject({request: '@Claude do that', refers_to: ['(by somebody else) years would be nice'], go_on: {said_since: [{who: 'session', text: 'Short names it is.'}]}})
  })

  it('that one knows what the first of several pictures answered', async () => {
    const id = world.put(FRIEND, {msgtype: 'm.text', body: 'this is in the way'})
    world.put(OWNER, {msgtype: 'm.image', body: 'a.png', url: 'mxc://x/one', 'm.relates_to': {'m.in_reply_to': {event_id: id}}})
    await world.write(OWNER, '@Claude move it', {msgtype: 'm.image', filename: 'b.png', url: 'mxc://x/two'})
    await world.session({state: 'leaving'})
    await world.openPull({number: 13, mergeable: false})
    expect(world.briefs.at(-1)).toMatchObject({refers_to: ['(by somebody else) this is in the way'], pictures: [1, 2], go_on: {}})
  })

  it('that one can see the pictures, those sent later too', async () => {
    world.media = {'x/one': PNG, 'x/two': PNG}
    const {id} = await world.write(OWNER, '@Claude move this button', {msgtype: 'm.image', filename: 'a.png', url: 'mxc://x/one'})
    await world.write(OWNER, 'b.png', {msgtype: 'm.image', url: 'mxc://x/two', 'm.relates_to': {rel_type: 'm.thread', event_id: id, is_falling_back: true, 'm.in_reply_to': {event_id: id}}})
    await world.session({seen: 1, state: 'leaving'})
    pass(5 * 24 * 60)
    await world.openPull({number: 13, mergeable: false})
    expect(world.briefs.at(-1)).toMatchObject({pictures: [1], go_on: {said_since: [{who: 'they', text: '(a picture)', pictures: [2]}]}})
    expect([(await world.picture(1)).status, (await world.picture(2)).status]).toEqual([200, 200])
  })

  it('its change waits for the owner if what the request referred to was edited and has a link now', async () => {
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'years would be nice'})
    await world.write(OWNER, '@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    await world.session({state: 'leaving'})
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: null}, {look_because: null}])
    Object.assign(world.events.get(id)!.content, {format: 'org.matrix.custom.html', formatted_body: '<a href="https://a.x">years</a> would be nice'})
    await world.openPull({number: 13, mergeable: false})
    expect(world.briefs.at(-1)).toMatchObject({refers_to: ['[years](https://a.x) would be nice']})
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: null}, {look_because: expect.stringContaining('a link')}])
  })

  it('that also counts if its change waited only because of a file before', async () => {
    const id = world.put(OWNER, {msgtype: 'm.file', body: 'years, as in here', filename: 'a.pdf', url: 'mxc://x/one'})
    await world.write(OWNER, '@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    await world.session({state: 'leaving'})
    const because = () => world.rows('SELECT look_because FROM claude_runs ORDER BY rowid DESC LIMIT 1')
    expect(because()).toEqual([{look_because: expect.stringContaining('couldn’t get')}])
    Object.assign(world.events.get(id)!.content, {format: 'org.matrix.custom.html', formatted_body: '<a href="https://a.x">years</a>, as in here'})
    await world.openPull({number: 13, mergeable: false})
    expect(because()).toEqual([{look_because: expect.stringContaining('a link')}])
  })

  it('it lasts as long as a first one, however old the request is', async () => {
    pass(5 * 24 * 60)
    await conflict()
    expect(await world.session()).toEqual({follow_ups: [], stop: false})
  })

  it('another one goes on a minute later if the homeserver failed at the wrong moment', async () => {
    let failures = 1
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.endsWith(`/event/${encodeURIComponent(thread)}`) && failures-- > 0 ? new Response('{}', {status: 502}) : world.fakeFetch(url, init)))
    await conflict()
    expect(world.briefs).toHaveLength(1)
    await world.nextMinute()
    expect(world.briefs).toHaveLength(2)
    expect(shown()).toContain(`You can watch here: ${SESSION}`)
    await world.session({state: 'leaving'})
    pass(4 * 60)
    await look()
    expect(world.last().body).toContain('I had it looked into once, without success')
  })

  /** The database is away for one kind of query, for one look. */
  const conflictWithout = async (query: RegExp) => {
    const {prepare} = world.env.DB
    const failing = vi.spyOn(world.env.DB, 'prepare').mockImplementation(sql => {
      if (query.test(sql)) throw new Error('the database is away')
      return prepare(sql)
    })
    await conflict()
    failing.mockRestore()
  }

  it('only one goes on, also if the database fails as soon as it has started, and it counts', async () => {
    await enter({dailyLimit: 1})
    await world.session({state: 'leaving'})
    await conflictWithout(/^UPDATE claude_runs SET.*session_url/)
    expect(world.briefs).toHaveLength(2)
    expect(shown()).toContain(`You can watch here: ${SESSION}`)
    await world.nextMinute()
    expect(world.briefs).toHaveLength(2)
    expect(world.rows('SELECT was_lost FROM claude_repairs')).toEqual([{was_lost: 0}])
  })

  it('the next look has one go on if the database failed before it could start', async () => {
    await world.session({state: 'leaving'})
    await conflictWithout(/FROM claude_pictures/)
    expect(world.briefs).toHaveLength(1)
    await world.nextMinute()
    expect(world.briefs).toHaveLength(2)
    expect(shown()).toContain(`You can watch here: ${SESSION}`)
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
    expect(mentions().filter(body => body.includes('can’t go in'))).toEqual([expect.stringContaining('couldn’t start a session for it: the limit')])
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

it('is a conflict also when GitHub hasn’t noticed it', async () => {
  world.pull!.mergeable = true
  world.hasConflict = true
  await world.finishChecks('success')
  expect(await news()).toEqual([expect.objectContaining({text: expect.stringContaining('newest `main`')})])
})

it('is noticed soon after a push to main', async () => {
  world.pull!.mergeable = false
  await world.nextMinute()
  expect(await news()).toEqual([])
  await world.pushToMain('main-1')
  await world.nextMinute()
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
    expect(given()).toEqual([expect.stringMatching(/checks failed\.\n│ Show the weekday\n\nI had it looked into 3 times[^]*claude\.ai/)])
    expect(world.said.filter(({text}) => text.includes('having this looked into'))).toHaveLength(3)
    expect(shown()).toMatch(/^The pull request can’t go in: its checks failed\./)
  })

  it('is what a ✅ is told, too', async () => {
    await fail(4)
    await world.react(OWNER, world.last().id)
    expect(world.last().body).toContain('can’t go in as it is')
  })

  it('is taken back when a person says what to do', async () => {
    await fail(4)
    await write('just drop the test')
    pass(5)
    await world.session({seen: 99})
    await push('sha-9', 'failure')
    // Quietly in the thread, because the message about it said for good that it can't go in.
    expect(world.last()).toMatchObject({body: expect.stringContaining('having this looked into'), content: {msgtype: 'm.notice', 'm.mentions': {}}})
    expect(given()).toHaveLength(1)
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
    expect(world.last().body).toContain('is ready for review')
    pass(5)
    await fail(4, 10)
    expect(given()).toHaveLength(2)
  })
})

describe('after a “stop”', () => {
  it('nobody works on it, and the thread says so once, quietly', async () => {
    await write('stop')
    const said = world.sent.length
    for (let time = 0; time < 2; time++) await conflict()
    expect(world.briefs).toHaveLength(1)
    expect(world.sent).toHaveLength(said + 1)
    expect(world.last()).toMatchObject({body: expect.stringContaining('told to stop'), content: {msgtype: 'm.notice', 'm.mentions': {}}})
  })

  it('nor when it comes while we are looking, though the session has just ended', async () => {
    await world.session({state: 'leaving'})
    let isSaid = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/commits/main') && !isSaid) {
        isSaid = true
        await write('stop')
      }
      return world.fakeFetch(url, init)
    })
    await conflict()
    expect(world.briefs).toHaveLength(1)
  })

})

describe('a draft', () => {
  const draft = async (over: object = {}) => {
    Object.assign(world.pull!, {draft: true, ...over})
    await look()
  }

  it('that conflicts is brought up to date by the session that works on it', async () => {
    await draft({mergeable: false})
    expect(await news()).toHaveLength(1)
  })

  it('that was left is nobody else’s to finish, because the owner would then be asked about it', async () => {
    await draft()
    await world.session({state: 'leaving'})
    pass(1)
    await draft({mergeable: false})
    await world.finishChecks('failure')
    expect(world.briefs).toHaveLength(1)
    pass(4 * 60)
    await world.checkUp()
    expect(mentions().at(-1)).toContain('still a draft')
  })

  it('has what its session says at the end notify who asked, also after a repair', async () => {
    await draft({mergeable: false})
    await world.session()
    await world.session({seen: 1, said: {id: 'one', text: 'I can’t mark it as ready.'}})
    expect(world.last()).toMatchObject({content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
  })

  it('is left alone after a “stop”, and Claude says no more about it', async () => {
    await draft()
    await write('stop')
    expect(world.last().body).toContain('is a draft, so nothing more happens')
    const said = world.sent.length
    pass(4 * 60)
    await draft({mergeable: false})
    await world.checkUp()
    expect([world.sent.length, world.briefs.length]).toEqual([said, 1])
  })
})

describe('the brakes', () => {
  it('aren’t let go when GitHub hasn’t worked out yet that main broke it', async () => {
    await world.finishChecks('success')
    for (let hour = 0; hour < 8; hour++) {
      pass(60)
      await world.session({state: 'leaving'})
      world.main = `main-${hour}`
      Object.assign(world.pull!, {mergeable: null})
      world.failedMerges = 1
      await world.finishDeploy('success')
      await conflict()
    }
    expect(world.briefs.length).toBeLessThanOrEqual(4)
    expect(mentions().filter(body => body.includes('can’t go in'))).toHaveLength(1)
  })

  it('hold for one pull request that keeps going wrong all day', async () => {
    await enter({dailyLimit: 2})
    for (let i = 0; i < 6; i++) {
      await world.session({state: 'leaving'})
      pass(20)
      world.main = `main-${i}`
      await conflict()
      pass(20)
      await push(`good-${i}`, 'success')
    }
    expect(world.briefs).toHaveLength(1 + 2)
  })

  it.each([['is there', 'listening', 1], ['has ended', 'leaving', 2]] as const)('hold when two looks see different things at the same moment, and the session %s', async (_, state, sessions) => {
    await world.session({state})
    world.pull!.mergeable = false
    let moves = 0
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/commits/main')) world.main = `main-${moves++}`
      return world.fakeFetch(url, init)
    })
    await Promise.all([look(), look()])
    expect(world.briefs).toHaveLength(sessions)
    expect(await news()).toHaveLength(sessions === 1 ? 1 : 0)
    // The words of a session that has ended, and nothing else.
    expect(since()).toHaveLength(sessions === 1 ? 0 : 1)
    expect(shown()).toContain('brought up to date')
  })

  it('hold when somebody tries to approve it again and again', async () => {
    await world.finishChecks('success')
    const page = (await world.openPage())!
    await world.session({state: 'leaving'})
    world.starts = Array.from({length: 9}, () => new Response('{}', {status: 429}))
    world.pull!.mergeable = false
    for (let time = 0; time < 6; time++) {
      expect(await world.sign(page)).toContain('doesn’t fit')
      pass(2)
    }
    expect(world.starts).toHaveLength(8)
  })
})

it('gives an old session its key back when no other could be started', async () => {
  pass(30) // silent for long, but not gone
  world.starts = [new Response('{}', {status: 429})]
  await conflict()
  expect(await world.session({key: world.briefs[0].chat_key})).toEqual({follow_ups: [], stop: false})
})

it('has what a session says about a repair notify nobody, unless a person wrote since', async () => {
  await conflict()
  await world.session()
  await world.session({seen: 1, said: {id: 'one', text: 'It fits again.'}})
  expect(world.last()).toMatchObject({body: expect.stringContaining('It fits again.'), content: {msgtype: 'm.notice', 'm.mentions': {}}})
  pass(1)
  await write('why did it not fit?')
  await world.session({seen: 1})
  await world.session({seen: 2, said: {id: 'two', text: 'Somebody else changed the dates.'}})
  expect(world.last()).toMatchObject({content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
})

it('has an answer to a person notify them, though it’s being repaired since', async () => {
  await world.session()
  const answer = (id: string) => world.session({seen: 9, state: 'busy', said: {id, text: 'On phones, too.', midway: true}})
  await write('on phones, too?')
  await conflict()
  await answer('one')
  expect(world.last()).toMatchObject({content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
  pass(1)
  await world.session({seen: 9})
  pass(1)
  await world.session({seen: 9, said: {id: 'two', text: 'Is that all?'}})
  // Nobody has asked anything since, so it's news.
  pass(1)
  await answer('three')
  expect(world.last()).toMatchObject({body: expect.stringContaining('On phones'), content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
})

it('has its last words notify a person whose question came right before what it had to repair', async () => {
  await world.session()
  await write('on phones, too?')
  await conflict()
  await world.session({seen: 9})
  pass(1)
  await world.session({seen: 9, said: {id: 'one', text: 'Yes. And it fits again.'}})
  expect(world.last()).toMatchObject({content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
})

it('has the first words of the next session notify a person whose question the one before never got', async () => {
  await world.session()
  await write('on phones, too?')
  pass(60)
  await conflict()
  expect(world.briefs).toHaveLength(2)
  const {follow_ups: [{id}]} = await world.session() as {follow_ups: {id: number}[]}
  await world.session({seen: id, said: {id: 'one', text: 'Yes. And it fits again.'}})
  expect(world.last()).toMatchObject({content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}}})
})

it('says nothing about hanging checks because the pull request is old, but does when they hang', async () => {
  pass(4 * 60)
  Object.assign(world.pull!, {head: {...world.pull!.head, sha: 'bbb'}})
  await look()
  expect(world.bodies().join()).not.toContain('may be stuck')
  pass(4 * 60)
  await look()
  expect(world.last().body).toContain('may be stuck')
})

it('leaves a new @Claude in the thread to a new session, when only an older request is being repaired', async () => {
  await world.session({state: 'leaving'})
  pass(1)
  await write('@Claude show the year')
  await world.session({state: 'leaving'})
  await conflict() // of the first
  const count = world.briefs.length
  pass(1)
  await write('@Claude make it bigger')
  expect(world.briefs).toHaveLength(count + 1)
  expect(world.briefs.at(-1)).toMatchObject({request: '@Claude make it bigger'})
})

it('changes nothing about who has to approve', async () => {
  await enter({ownerSkipsApproval: true})
  pass(1)
  await conflict()
  await push('bbb', 'success') // before the session said that it has it
  expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
})

it('starts when somebody approves it too late, too, and says why it isn’t merged though nothing could be started', async () => {
  await world.finishChecks('success')
  const page = (await world.openPage())!
  world.pull!.mergeable = false
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.endsWith('/commits/main') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
  expect(await world.sign(page)).toContain('doesn’t fit')
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.sign(page)
  expect(world.merges).toEqual([])
  expect(await news()).toHaveLength(1)
})

it.each([true, false])('checks the invitation again before a repair (still joined: %s)', async joined => {
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  world.invited.set(FRIEND, OWNER)
  await world.write(FRIEND, '@Claude show the weekday')
  await world.openPull()
  if (!joined) world.invited.delete(FRIEND)
  await conflict()
  expect(await news()).toHaveLength(joined ? 1 : 0)
})

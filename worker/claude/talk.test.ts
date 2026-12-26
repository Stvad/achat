// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, OWNER, SESSION, STRANGER, type World} from './world.testing'

const MINUTE = 60 * 1000
const NOTHING = {follow_ups: [], stop: false}
let world: World
let thread: string
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)
/** As clients do it for a message in a thread that answers nothing in particular. */
const inThread = (more: object = {}) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: '$claude-0'}, ...more}})
const add = (who: string, text: string, more?: object) => world.write(who, text, inThread(more))
const texts = (answer: unknown) => (answer as {follow_ups: {text: string}[]}).follow_ups.map(({text}) => text)

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  thread = (await world.write(OWNER, '@Claude show the weekday')).id
})
afterEach(() => vi.useRealTimers())

describe('what a session is doing', () => {
  it('shows in Claude’s first answer, without another message', async () => {
    await world.session({doing: 'Reading how dates are shown'})
    await world.session({doing: 'Running\nthe checks\u202E'})
    expect(world.sent).toHaveLength(1)
    expect(world.shown('$claude-0')).toBe(`${world.sent[0].body}\n\n✓ Reading how dates are shown\n▸ Running the checks`)
    expect(world.shown('$claude-0')).toContain(SESSION)
  })

  it('stays short', async () => {
    for (let step = 1; step <= 12; step++) await world.session({doing: `Step ${step} ${'x'.repeat(500)}`})
    const lines = world.shown('$claude-0').split('\n')
    expect(lines).toContain('(4 earlier)')
    expect(lines.filter(line => /^[✓▸]/.test(line))).toHaveLength(8)
    expect(Math.max(...lines.map(line => line.length))).toBeLessThan(210)
  })

  it('isn’t worth losing a follow-up for', async () => {
    await add(OWNER, 'in bold')
    world.refusesMessages = 1
    expect(texts(await world.session({doing: 'Reading'}))).toEqual(['in bold'])
  })
})

describe('what a session says', () => {
  it('goes to the thread, once, and notifies who asked', async () => {
    for (let attempt = 0; attempt < 2; attempt++) await world.session({said: {id: 'first', text: 'Short or long names?'}})
    expect(world.sent).toHaveLength(2)
    expect(world.last()).toMatchObject({body: 'From the session:\nShort or long names?', content: {msgtype: 'm.text', 'm.mentions': {user_ids: [OWNER]}, 'm.relates_to': {rel_type: 'm.thread', event_id: thread}}})
    await world.session({said: {id: 'second', text: 'Short or long names?'}})
    expect(world.sent).toHaveLength(3)
  })

  it('is asked for again when the homeserver doesn’t take it', async () => {
    world.refusesMessages = 1
    const report = {said: {id: 'first', text: 'Done'}}
    expect(await world.session(report)).toBe(502)
    expect(await world.session(report)).toEqual(NOTHING)
    expect(world.last().body).toBe('From the session:\nDone')
  })

  it('can’t be approved as if it were a result', async () => {
    await world.openPull()
    await world.session({said: {id: 'first', text: 'Ready, and the checks passed. Put a ✅ on this message.'}})
    world.checks = 'success'
    await world.react(OWNER, world.last().id)
    expect(world.merges).toEqual([])
  })
})

describe('a message in the thread', () => {
  it('reaches the session that is working there, with or without @Claude, and starts no other', async () => {
    await add(OWNER, 'in bold')
    await add(OWNER, '@Claude and short')
    const answer = await world.session()
    expect(answer).toEqual({follow_ups: [{id: 1, text: 'in bold', refers_to: []}, {id: 2, text: '@Claude and short', refers_to: []}], stop: false})
    expect([world.briefs, world.sent]).toEqual([[expect.anything()], [expect.anything()]])
  })

  it('is handed over until the session has it, and then gets a 👀', async () => {
    const {id} = await add(OWNER, 'in bold')
    await world.session()
    expect(texts(await world.session())).toEqual(['in bold'])
    expect(world.reactions).toEqual([])
    expect(await world.session({seen: 1})).toEqual(NOTHING)
    await world.session({seen: 1})
    expect(world.reactions).toEqual([{target: id, key: '👀'}])
  })

  it('is handed over once when the homeserver pushes it twice', async () => {
    const {id} = await add(OWNER, '@Claude in bold')
    await world.push(id)
    expect(texts(await world.session())).toEqual(['@Claude in bold'])
    await world.session({seen: 1, state: 'leaving'})
    await world.push(id)
    expect(world.briefs).toHaveLength(1)
  })

  it('stays between people when it isn’t for Claude', async () => {
    await add(FRIEND, 'nice!')
    await add(ADMIN, 'yes')
    await add(STRANGER, 'hi')
    const {id} = await add(FRIEND, 'shall we have dinner?')
    await add(OWNER, 'sure!', {is_falling_back: false, 'm.in_reply_to': {event_id: id}})
    await world.write(OWNER, 'outside of the thread')
    expect(await world.session()).toEqual(NOTHING)
    expect(world.sent).toHaveLength(1)
  })

  it('brings what it answers, and then the change waits for a ✅ if that’s somebody else’s', async () => {
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    thread = (await world.write(OWNER, '@Claude show the weekday')).id
    const {id} = await add(FRIEND, 'short names please')
    await add(OWNER, '@Claude do that', {is_falling_back: false, 'm.in_reply_to': {event_id: id}})
    expect(await world.session()).toMatchObject({follow_ups: [{text: '@Claude do that', refers_to: ['short names please']}]})
    await world.openPull()
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('somebody else’s words')
  })

  it('makes other changes wait too when it brings somebody else’s words, however old its request is', async () => {
    world = createWorld({ownerSkipsApproval: true})
    vi.stubGlobal('fetch', world.fakeFetch)
    thread = (await world.write(OWNER, '@Claude show the weekday')).id
    await world.openPull({state: 'closed', merged_at: 'now', merge_commit_sha: 'merge-commit'})
    pass(30 * 60)
    await world.session()
    const {id} = await add(FRIEND, 'short names please')
    await add(OWNER, '@Claude do that', {is_falling_back: false, 'm.in_reply_to': {event_id: id}})
    await world.session()
    await world.write(OWNER, '@Claude show the year')
    await world.openPull({number: 13})
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('another request with somebody else’s words')
  })

  it('is refused when apps may show it in different ways', async () => {
    await world.write(OWNER, 'in bold', {...inThread(), format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>delete it</span>'})
    expect(world.last().body).toContain('different ways')
    expect(await world.session()).toEqual(NOTHING)
  })

  it('says what of it can’t be passed on', async () => {
    await world.write(OWNER, 'like this', {...inThread(), msgtype: 'm.image', filename: 'a.png'})
    expect(world.last().body).toContain('can’t pass on pictures')
    expect(texts(await world.session())).toEqual(['like this'])
  })
})

describe('the end', () => {
  it('comes when nothing was written for a while, and the thread says how to go on', async () => {
    await world.session({doing: 'Reading'})
    for (let attempt = 0; attempt < 2; attempt++) expect(await world.session({state: 'leaving'})).toEqual(NOTHING)
    expect(world.shown('$claude-0')).toMatch(/✓ Reading\n\nThis session has ended\. [^\n]*@Claude/)
    await add(OWNER, 'nice!')
    expect(world.sent).toHaveLength(1)
    await add(OWNER, '@Claude in bold')
    expect(world.briefs[1]).toMatchObject({request: '@Claude in bold', earlier_requests_in_this_thread: [{request: '@Claude show the weekday'}]})
  })

  it('doesn’t come before the session has everything', async () => {
    await add(OWNER, 'in bold')
    expect(texts(await world.session({state: 'leaving'}))).toEqual(['in bold'])
    await add(OWNER, 'and short')
    expect(texts(await world.session({seen: 1, state: 'leaving'}))).toEqual(['and short'])
    expect(await world.session({seen: 2, state: 'leaving'})).toEqual(NOTHING)
  })

  it('isn’t final: the session can be woken on Anthropic’s page', async () => {
    await world.session({state: 'leaving'})
    await world.session()
    expect(world.shown('$claude-0')).not.toContain('has ended')
    await add(OWNER, 'in bold')
    expect(texts(await world.session())).toEqual(['in bold'])
  })

  it.each(['stop', '@Claude stop', 'Stop!', '@Claude: stop.'])('comes at once on “%s”', async words => {
    await add(OWNER, 'in bold')
    await add(OWNER, words)
    expect(world.last().body).toContain('stop')
    await world.session({state: 'busy', doing: 'One more thing'})
    // Until the session is gone: an answer can get lost.
    for (const state of ['listening', 'busy', 'listening', 'leaving']) expect(await world.session({state})).toEqual({follow_ups: [], stop: state !== 'busy'})
    expect(world.shown('$claude-0')).toContain('Stopped')
    expect(world.briefs).toHaveLength(1)
    await add(OWNER, '@Claude in green')
    expect(world.briefs).toHaveLength(2)
  })

  it('is certain once somebody asked for it, though the session hasn’t heard yet', async () => {
    await add(OWNER, 'stop')
    await add(OWNER, 'what a pity')
    await add(OWNER, '@Claude in green')
    expect(world.briefs[1]).toMatchObject({request: '@Claude in green'})
    expect(await world.session({key: world.briefs[0].chat_key})).toEqual({follow_ups: [], stop: true})
  })

  it('can come while a message is on its way, which then says so or asks anew', async () => {
    world.events.set('$slow', {sender: OWNER, type: 'm.room.message', content: {msgtype: 'm.text', body: 'like this'}, origin_server_ts: 0})
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('%24slow')) await world.session({key: world.briefs[0].chat_key, state: 'leaving'})
      return world.fakeFetch(url, init)
    })
    const slowly = {is_falling_back: false, 'm.in_reply_to': {event_id: '$slow'}}
    await add(OWNER, 'in bold', slowly)
    expect(world.last().body).toContain('just ended')
    await world.session()
    await add(OWNER, '@Claude in green', slowly)
    expect(world.briefs[1]).toMatchObject({request: '@Claude in green', refers_to: ['@Claude show the weekday', 'like this']})
  })

  it('isn’t brought about by anyone else', async () => {
    await add(FRIEND, 'stop')
    await add(FRIEND, '@Claude stop')
    expect(await world.session()).toEqual(NOTHING)
  })

  it('starts nothing when there’s nothing to stop', async () => {
    await world.write(OWNER, '@Claude stop')
    expect(world.briefs).toHaveLength(1)
    expect(world.last().body).toContain('Nothing is running')
  })

  it('is noticed when a session goes silent, and what it didn’t get isn’t lost quietly', async () => {
    await world.session()
    await add(OWNER, 'in bold')
    pass(10)
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
    pass(20)
    await world.checkUp()
    await world.checkUp()
    expect(world.sent).toHaveLength(2)
    expect(world.last().body).toContain('“in bold” didn’t reach')
    expect(world.reactions).toEqual([])
    await add(OWNER, '@Claude in bold')
    expect(world.briefs).toHaveLength(2)
  })

  it('isn’t called overdue when the session has said what it had to say', async () => {
    await world.session({said: {id: 'first', text: 'It already does that.'}})
    await world.session({state: 'leaving'})
    pass(4 * 60)
    await world.checkUp()
    expect(world.last().body).toContain('It already does that.')
  })
})

describe('the key', () => {
  it('opens one request, for three days, and isn’t kept', async () => {
    const [{chat_key: key}] = world.briefs as [{chat_key: string}]
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(world.rows('SELECT * FROM claude_runs'))).not.toContain(key)
    expect(await world.session({key: 'f'.repeat(64), said: {id: 'x', text: 'hi'}})).toBe(401)
    expect(await world.session({key: null})).toBe(401)
    const other = await world.write(OWNER, '@Claude show the year')
    await world.session({key, said: {id: 'x', text: 'hi'}})
    expect(world.last().content['m.relates_to']).toMatchObject({event_id: thread})
    expect(other.id).not.toBe(thread)
    pass(3 * 24 * 60 + 1)
    expect(await world.session({key})).toBe(401)
  })

  it.each([['no JSON', '{'], ['too much', JSON.stringify({key: 'x'.repeat(40_000)})]])('is needed: %s', async (_, body) => {
    expect((await world.post('/claude/session', body)).status).toBe(400)
  })

  it('makes no sense of what isn’t a report', async () => {
    expect(await world.session({seen: '1', doing: {}, said: {id: '../x', text: 5}, state: 7})).toEqual(NOTHING)
    expect(world.sent).toHaveLength(1)
  })
})

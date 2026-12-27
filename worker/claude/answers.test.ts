// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, PNG, STRANGER, type World} from './world.testing'

// The last words of a session were a question, and it has ended. An answer in the thread starts another one, without @Claude.

const MINUTE = 60 * 1000
const QUESTION = 'It’s there.\n\nShort or long names?'
let world: World
let thread: string
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)
const inThread = (more: object = {}) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}, ...more}})
const add = (who: string, text: string, more: object = {}) => world.write(who, text, {...inThread(), ...more})
const leave = async () => {
  await world.session({state: 'leaving', seen: 99})
  pass(1)
}
/** A session says that as its last words, and ends. */
const endWith = async (text: string) => {
  await world.session({said: {id: `said-${Date.now()}`, text}, seen: 99})
  pass(20)
  await leave()
}
const enter = async (asker = OWNER, options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
  world.invited.set(FRIEND, OWNER)
  thread = (await world.write(asker, '@Claude show the weekday')).id
  pass(1)
}
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await enter()
})
afterEach(() => vi.useRealTimers())
const HINT = 'Nobody has read that'

describe('an answer to the last question', () => {
  it('starts a session that knows the request and the question, once', async () => {
    await endWith(QUESTION)
    expect(world.last().body).toMatch(/^This session has ended\. If you answer its question here, a new one goes on/)
    const {id} = await add(OWNER, 'short')
    await world.push(id)
    expect(world.briefs).toHaveLength(2)
    expect(world.briefs[1]).toMatchObject({
      request: 'short', refers_to: ['@Claude show the weekday', '│ It’s there.\n│ \n│ Short or long names?'],
      earlier_requests_in_this_thread: [{request: '@Claude show the weekday', said_since: [{who: 'session', text: QUESTION}]}],
    })
    expect(world.last()).toMatchObject({body: expect.stringMatching(/^On it, in a new session that knows/), content: {'m.mentions': {user_ids: [OWNER]}}})
  })

  it('has the question in it once, also when it’s written as an answer to that message', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    const {id} = world.last()
    pass(20)
    await leave()
    await add(OWNER, 'short', inThread({is_falling_back: false, 'm.in_reply_to': {event_id: id}}))
    expect(world.briefs[1].refers_to).toHaveLength(2)
  })

  it('counts also when the change is merged already', async () => {
    await world.session({said: {id: 'x', text: 'Ready. Shall I do the same for the year?'}})
    pass(1)
    await world.openPull()
    await world.finishChecks('success')
    await world.sign()
    expect(world.merges).toHaveLength(1)
    pass(20)
    await leave()
    await add(OWNER, 'yes')
    expect(world.briefs).toHaveLength(2)
  })

  it('goes to the session as long as that’s there', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(1)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(1)
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'short'}]})
  })

  it('doesn’t go to an older session in the thread that only went silent', async () => {
    pass(30)
    await add(OWNER, '@Claude and in bold')
    await endWith(QUESTION)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(3)
  })

  it('starts one also when the session that asked went away without a word', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(21)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(2)
  })

  it('can be given again when the first one didn’t reach the session any more', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(19)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(1)
    pass(30)
    await world.checkUp()
    expect(world.last().body).toContain('“short” didn’t reach the session')
    await add(OWNER, 'short, I said')
    expect(world.briefs).toHaveLength(2)
    expect(world.briefs[1]).toMatchObject({earlier_requests_in_this_thread: [{said_since: [{who: 'session'}, {who: 'they', text: 'short'}]}]})
  })

  it('counts also after the session had something to put right, and said nothing about it', async () => {
    await world.openPull()
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(1)
    world.pull!.mergeable = false
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(await world.session()).toMatchObject({follow_ups: [{from: 'achat'}]})
    await world.session({seen: 1})
    pass(20)
    await leave()
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(2)
  })

  it('may have a picture with it', async () => {
    await endWith(QUESTION)
    world.media = {'x/one': PNG}
    await add(OWNER, 'like this', {msgtype: 'm.image', filename: 'a.png', url: 'mxc://x/one'})
    expect(world.briefs[1]).toMatchObject({request: 'like this', pictures: [1]})
  })

  it('counts towards the day’s limit, and Claude says so', async () => {
    await enter(OWNER, {dailyLimit: 1})
    await endWith(QUESTION)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(1)
    expect(world.last().body).toContain('That’s all for today')
  })

  it('can be given again if Anthropic refused to start a session for it', async () => {
    await endWith(QUESTION)
    world.starts = [new Response('{}', {status: 429})]
    await add(OWNER, 'short')
    expect(world.last().body).toContain('I couldn’t start')
    pass(60)
    await add(OWNER, 'short, please')
    expect(world.briefs).toHaveLength(2)
  })

  it('brings somebody else’s words in where it did before, so the change waits for the owner', async () => {
    await enter(FRIEND, {ownerSkipsApproval: true})
    await endWith(QUESTION)
    await add(OWNER, 'short')
    expect(world.briefs).toHaveLength(2)
    expect(world.rows('SELECT asker, look_because FROM claude_runs ORDER BY created_at DESC LIMIT 1')).toEqual([{asker: OWNER, look_because: expect.stringContaining('somebody else')}])
  })
})

describe('nothing starts', () => {
  const nothing = async (act: () => Promise<unknown>) => {
    const before = world.briefs.length
    await act()
    expect(world.briefs).toHaveLength(before)
  }

  it.each(['It’s ready.', 'Which one? I took the short ones.', 'You wrote:\n\n> Short or long?'])('after last words that ask nothing: %s', async words => {
    await endWith(words)
    expect(world.last().body).toContain('To go on, write “@Claude …” here')
    await nothing(() => add(OWNER, 'thanks'))
    expect(world.last().body).toContain(HINT)
  })

  it('when only an earlier message asked something', async () => {
    await world.session({said: {id: 'a', text: QUESTION}})
    pass(1)
    await endWith('I took the short ones.')
    await nothing(() => add(OWNER, 'thanks'))
  })

  it('for a “thanks” after the answer', async () => {
    await endWith(QUESTION)
    await add(OWNER, 'short')
    pass(1)
    await nothing(() => add(OWNER, 'thanks'))
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'thanks'}]})
    await endWith('Done.')
    await nothing(() => add(OWNER, 'great'))
  })

  it('when the session had the answer, and ended without another word', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(1)
    await add(OWNER, 'short')
    await world.session()
    pass(20)
    await world.session({seen: 1})
    await leave()
    await nothing(() => add(OWNER, 'thanks'))
  })

  it('when a session has begun since, even if that one ended without a word', async () => {
    await endWith(QUESTION)
    await add(OWNER, '@Claude never mind, show the year')
    pass(1)
    await leave()
    await nothing(() => add(OWNER, 'thanks'))
    expect(world.last().body).toContain(HINT)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['an edit', () => world.write(OWNER, '* short', {'m.new_content': {msgtype: 'm.text', body: 'short'}, 'm.relates_to': {rel_type: 'm.replace', event_id: thread}})],
    ['a reaction', () => world.react(OWNER, world.last().id)],
    ['a picture without words', () => add(OWNER, 'a.png', {msgtype: 'm.image', url: 'mxc://x/one'})],
    ['what a program says in passing', () => add(OWNER, 'short', {msgtype: 'm.notice'})],
    ['a “stop”', () => add(OWNER, 'stop')],
    ['somebody who may not ask', () => add(STRANGER, 'short')],
    ['a friend, in a thread that isn’t theirs', () => add(FRIEND, 'short')],
    ['something in the room, outside of the thread', () => world.write(OWNER, 'short')],
    ['an answer to another person', async () => {
      const {id} = await add(FRIEND, 'coffee?')
      return add(OWNER, 'yes', inThread({is_falling_back: false, 'm.in_reply_to': {event_id: id}}))
    }],
  ])('for %s', async (_, act) => {
    await endWith(QUESTION)
    await nothing(act)
  })

  it('once somebody said “stop”', async () => {
    await world.session({said: {id: 'x', text: QUESTION}})
    pass(1)
    await add(OWNER, 'stop')
    await leave()
    await nothing(() => add(OWNER, 'short'))
  })

  it('for an old message that somebody has me look at again', async () => {
    await endWith('Done.')
    const {id} = await add(OWNER, 'thanks')
    pass(1)
    await add(OWNER, '@Claude and in bold')
    pass(1)
    await endWith(QUESTION)
    await nothing(() => world.push(id))
  })

  it('for a friend who is no longer invited', async () => {
    await enter(FRIEND)
    await endWith(QUESTION)
    world.invited.delete(FRIEND)
    await nothing(() => add(FRIEND, 'short'))
  })
})

describe('of two answers at once, one starts a session', () => {
  /** The second comes up right before the first one's session would start. */
  const both = async (one: [string, string], other: [string, string]) => {
    let hasCome = false
    const {prepare} = world.env.DB
    world.env.DB.prepare = sql => {
      const statement = prepare(sql)
      if (hasCome || !sql.includes('INSERT INTO claude_runs')) return statement
      hasCome = true
      return {...statement, bind: (...values: Parameters<typeof statement.bind>) => {
        const bound = statement.bind(...values)
        return {...bound, first: async <Row>() => {
          await add(...other)
          return bound.first<Row>()
        }}
      }}
    }
    await add(...one)
    expect(hasCome).toBe(true)
  }

  it('and that one gets the other, too, if its sender may steer it', async () => {
    await enter(FRIEND)
    await endWith(QUESTION)
    await both([OWNER, 'long'], [FRIEND, 'short'])
    expect(world.briefs).toHaveLength(2)
    expect(world.briefs[1].request).toBe('short')
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'long'}]})
  })

  it('and whoever may not steer it hears that', async () => {
    await enter(FRIEND)
    await endWith(QUESTION)
    await both([FRIEND, 'short'], [OWNER, 'long'])
    expect(world.briefs).toHaveLength(2)
    expect(world.briefs[1].request).toBe('long')
    expect(world.last()).toMatchObject({body: expect.stringContaining('came a moment before yours'), content: {'m.mentions': {user_ids: [FRIEND]}}})
    expect(await world.session()).toMatchObject({follow_ups: []})
  })

  it('also with one left for the day', async () => {
    await enter(OWNER, {dailyLimit: 2})
    await endWith(QUESTION)
    await both([OWNER, 'short'], [OWNER, 'and bold'])
    expect(world.briefs).toHaveLength(2)
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'short'}]})
  })
})

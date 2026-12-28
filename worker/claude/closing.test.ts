// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, finding, FRIEND, MERGED, OWNER, type World} from './world.testing'

// Once the thread has the message about a session's pull request, what the session says about its change is there already.
// It hears that its words weren't posted, so that it can say what's new in them.

let world: World
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: '$event-0'}}
const write = (who: string, text: string) => world.write(who, text, inThread)
const says = (text: string, more: object = {}, said: object = {}) => world.session({seen: 99, state: 'listening', ...more, said: {id: `x${world.requested.length}`, text, asked: true, ...said}})
/** What was posted since, with whom it notifies. */
const posted = async (act: () => Promise<unknown>) => {
  const before = world.sent.length
  await act()
  return world.sent.slice(before).map(({body, content}) => [body, (content['m.mentions'] as {user_ids?: string[]}).user_ids ?? []])
}
const READY = 'It’s ready for the owner’s approval.'
const WITHHELD = {follow_ups: [], stop: false, withheld: true}
const look = () => world.webhook('pull_request', {pull_request: {number: 12}})

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-28')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  world.invited.set(FRIEND, OWNER)
  await world.write(OWNER, '@Claude show the weekday')
  await world.session()
  pass(5)
})
afterEach(() => vi.useRealTimers())

describe('once the thread has the message about its pull request, a session’s words', () => {
  beforeEach(async () => {
    await world.openPull()
    pass(5)
  })

  it('aren’t posted, and it hears that', async () => {
    expect(await posted(async () => expect(await says(READY)).toEqual(WITHHELD))).toEqual([])
  })

  it.each([
    ['its checks have passed', () => world.finishChecks('success')],
    ['it’s merged', async () => { await world.finishChecks('success'); await world.sign() }],
    ['it’s merged elsewhere', async () => { Object.assign(world.pull!, MERGED); await look() }],
    ['it’s closed', async () => { world.pull!.state = 'closed'; await look() }],
    ['its checks failed and it’s being repaired', () => world.finishChecks('failure')],
  ])('nor when %s', async (_, happens) => {
    await happens()
    pass(1)
    expect(await posted(async () => expect(await says(READY)).toMatchObject({withheld: true}))).toEqual([])
  })

  it('nor is what it’s doing', async () => {
    expect(await posted(async () => expect(await world.session({doing: 'It’s ready, and GitHub is running the checks'})).not.toHaveProperty('withheld'))).toEqual([])
  })

  it('are posted if they ask something new, and can be answered', async () => {
    expect(await posted(async () => expect(await says('It’s done.\n\nIn bold, too?')).not.toHaveProperty('withheld'))).toEqual([['│ It’s done.\n│ \n│ In bold, too?', [OWNER]]])
    pass(1)
    expect(await posted(() => says('I’m still waiting. In bold, too?', {}, {asked: false}))).toEqual([])
    expect(await posted(() => says('Or in blue?')), 'another one').toHaveLength(1)
    await write(OWNER, 'yes')
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'yes'}]})
  })

  it.each([OWNER, FRIEND])('are posted if %s has written to it since, and notify them', async who => {
    await write(who, 'and short, please')
    await world.session({seen: 99}) // as the hook says that it has it
    pass(1)
    const [[body, whom], ...more] = await posted(async () => expect(await says('Short names now.')).not.toHaveProperty('withheld'))
    expect([body, whom, more]).toEqual(['│ Short names now.', who === OWNER ? [OWNER] : [OWNER, FRIEND], []])
    // That has been answered.
    pass(1)
    expect(await posted(() => says(READY))).toEqual([])
  })

  it('are still posted after it has said that it’s at it', async () => {
    await write(OWNER, 'and short, please')
    await world.session({seen: 99})
    pass(1)
    expect(await posted(() => says('Making them short.', {}, {goes_on: true}))).toHaveLength(1)
    pass(1)
    expect(await posted(() => world.session({seen: 99, doing: 'Trying it on a tablet'}))).toHaveLength(1)
    expect(await posted(() => says('They don’t fit on tablets, so I left them.'))).toEqual([['│ They don’t fit on tablets, so I left them.', [OWNER]]])
  })

  it('aren’t called withheld when they were posted and only our answer got lost', async () => {
    await write(OWNER, 'and short, please')
    await world.session({seen: 99})
    pass(1)
    const again = () => says('Short names now.', {}, {id: 'the-same'})
    expect(await posted(async () => { for (let i = 0; i < 2; i++) expect(await again()).not.toHaveProperty('withheld') })).toHaveLength(1)
  })

  it('are called withheld again when our answer got lost, whoever started that turn', async () => {
    for (const asked of [true, false]) {
      world.pull!.mergeable = false
      await look()
      await world.session()
      await world.session({seen: 99})
      pass(1)
      for (let i = 0; i < 2; i++) expect(await says('It fits again.', {}, {id: `same-${asked}`, asked})).toMatchObject({withheld: true})
      world.pull!.mergeable = true
      await look()
      pass(200)
      world.main += '+'
    }
  })

  it('are treated alike when they come as what it’s doing, because something forgotten still runs', async () => {
    const doing = (text: string, asked = true) => world.session({seen: 99, state: 'listening', doing: text, asked})
    expect(await posted(async () => expect(await doing('One gap: not on iPads.')).toMatchObject({withheld: true}))).toEqual([])
    expect(await posted(async () => expect(await doing('It’s done.\n\nIn bold, too?')).not.toHaveProperty('withheld'))).toEqual([['│ It’s done. In bold, too?', []]])
    // Those of a turn that nobody started are never posted, so there's nothing to hear about them.
    await says(READY)
    pass(1)
    expect(await doing('It’s merged.', false)).not.toHaveProperty('withheld')
  })

  it('that say what it’s doing cost nothing when the homeserver is away', async () => {
    await write(OWNER, 'and short, please')
    world.homeserverError = 502
    expect(await world.session({doing: 'Making them short'})).toMatchObject({follow_ups: [{text: 'and short, please'}]})
  })

  it('show what it’s doing again after somebody has written', async () => {
    await write(OWNER, 'and short, please')
    await world.session({seen: 99})
    expect(await posted(() => world.session({seen: 99, doing: 'Making them short'}))).toEqual([['│ Making them short', []]])
  })

  it('aren’t held back for what it hasn’t got yet', async () => {
    await write(OWNER, 'and short, please')
    expect(await posted(() => says(READY, {seen: 0}))).toEqual([])
  })

  it('are posted with the code of an extension', async () => {
    expect(await posted(() => says('Here:\n```js\n/** @name Quiet */\nexport default ({change}) => []\n// End\n```'))).toHaveLength(1)
  })

  it('are always posted as an answer or news, which it says on purpose', async () => {
    expect(await posted(() => says('One gap: not on iPads.', {state: 'busy'}, {midway: true}))).toEqual([['│ One gap: not on iPads.', [OWNER]]])
  })

  it('are posted when the pull request is a draft again, because it can’t go on by itself', async () => {
    world.pull!.draft = true
    await look()
    expect(await posted(() => says('I can’t get it to pass.'))).toEqual([['│ I can’t get it to pass.', [OWNER]]])
  })

  it('are posted when that message was deleted', async () => {
    world.events.get(world.last().id)!.content = {}
    expect(await posted(() => says(READY))).toHaveLength(1)
  })

  it('end its turn all the same: with what a review found, and as its last ones', async () => {
    world.comments = [finding(1)]
    await look()
    await world.session()
    await world.session({seen: 99})
    pass(1)
    expect(await says('That finding is wrong.')).toMatchObject({withheld: true})
    pass(1)
    expect(await posted(() => world.finishChecks('success'))).toEqual([])
    expect(world.shown(world.sent.find(({body}) => body.startsWith('The pull request is ready'))!.id)).toContain('It needs the owner’s approval')
    expect(world.rows('SELECT said_at IS NOT NULL AS has FROM claude_runs')).toEqual([{has: 1}])
  })

  it('are known to the next session in the thread, which hears that nobody has read them', async () => {
    await says('Short names it is.')
    await world.session({state: 'leaving'})
    await write(OWNER, '@Claude and the month')
    expect(world.briefs.at(-1)).toMatchObject({earlier_requests_in_this_thread: [{said_since: [{who: 'session', text: '(not posted, so nobody here has read it) Short names it is.'}]}]})
  })

  it('come again when the homeserver was away, and aren’t taken for told by mistake', async () => {
    world.homeserverError = 502
    expect(await says(READY)).toBe(502)
    world.homeserverError = null
    expect(await says(READY)).toEqual(WITHHELD)
  })

  it('leave alone what nobody asked for, about which it hears nothing', async () => {
    await says(READY)
    pass(1)
    expect(await says('It’s merged.', {}, {asked: false})).toEqual({follow_ups: [], stop: false})
  })
})

describe('what a person wrote before the thread had the message about the pull request', () => {
  const before = async (who = FRIEND) => {
    await write(who, 'on tablets, too?')
    await world.session({seen: 99})
    pass(1)
  }
  const opens = async () => {
    await world.openPull()
    pass(5)
  }

  it.each([OWNER, FRIEND])('is still answered by the last words after it, and %s is notified', async who => {
    await before(who)
    await opens()
    expect(await posted(async () => expect(await says('No, tablets don’t show it.')).not.toHaveProperty('withheld'))).toEqual([['│ No, tablets don’t show it.', who === OWNER ? [OWNER] : [OWNER, FRIEND]]])
    pass(1)
    expect(await posted(async () => expect(await says(READY)).toMatchObject({withheld: true})), 'that was the answer').toEqual([])
  })

  it.each<[string, object, object]>([
    ['with an answer while it went on', {state: 'busy'}, {midway: true}],
    ['with its last words then', {}, {}],
  ])('needs nothing more if it was answered %s', async (_, more, said) => {
    await before()
    await says('No, tablets don’t show it.', more, said)
    pass(1)
    await opens()
    expect(await posted(async () => expect(await says(READY)).toMatchObject({withheld: true}))).toEqual([])
  })

  it('isn’t answered by words that only say it goes on with something', async () => {
    await before()
    await says('I’m trying that.', {}, {goes_on: true})
    pass(1)
    await opens()
    expect(await posted(() => says('No, tablets don’t show it.'))).toHaveLength(1)
  })
})

it('a session’s words are posted while there’s no pull request, or a draft', async () => {
  expect(await posted(() => says('It already does that.'))).toEqual([['│ It already does that.', [OWNER]]])
  await world.openPull({draft: true})
  await write(OWNER, 'ok')
  expect(await posted(() => says('I can’t mark it as ready.'))).toHaveLength(1)
})

it('they aren’t if the message is still to come: the thread was told that it does', async () => {
  world.files = [{filename: '.github/CODEOWNERS', additions: 1, deletions: 0}]
  await world.openPull()
  expect(world.last().body).toContain('I’ll say what changed when its checks are done')
  pass(1)
  expect(await posted(() => says(READY))).toEqual([])
  expect(await posted(() => world.finishChecks('success'))).toHaveLength(1)
})

it('nor what it says about a repair before anybody has heard of its pull request, unless somebody has written', async () => {
  world.hasConflict = true
  world.checks = 'success'
  await world.openPull({mergeable: false})
  await world.session()
  await world.session({seen: 99})
  pass(1)
  expect(await posted(() => says('It fits again.'))).toEqual([])
  await write(OWNER, 'on phones, too?')
  await world.session({seen: 99})
  pass(1)
  expect(await posted(() => says('Yes.'))).toEqual([['│ Yes.', [OWNER]]])
})

describe('that a session has ended', () => {
  const leave = (more: object = {}) => posted(async () => {
    pass(20)
    await world.session({seen: 99, state: 'leaving', ...more})
  })
  const ENDED = [[expect.stringMatching(/^This session has ended\. To go on, write/), []]]

  it('is said if somebody would wait for it: it went without a word', async () => {
    expect(await leave()).toEqual(ENDED)
  })

  it('or without a word on what somebody has written', async () => {
    await says('It already does that.')
    pass(1)
    await write(OWNER, 'and on tablets?')
    await world.session({seen: 99})
    expect(await leave()).toEqual(ENDED)
  })

  it('or on what somebody has written after the merge', async () => {
    await world.openPull()
    await world.finishChecks('success')
    await world.sign()
    await write(OWNER, 'and on tablets?')
    await world.session({seen: 99})
    expect(await leave()).toEqual(ENDED)
  })

  it('or after it had only said that it goes on with something', async () => {
    await says('I’m trying it on a tablet.', {}, {goes_on: true})
    expect(await leave()).toEqual(ENDED)
  })

  it('or with a question that’s open, also after the merge', async () => {
    const OPEN = [[expect.stringMatching(/^This session has ended\. If you answer its question here/), []]]
    await says('Which one?')
    expect(await leave()).toEqual(OPEN)
    await world.openPull()
    await world.finishChecks('success')
    await world.sign()
    await world.session({seen: 99})
    pass(1)
    await says('It’s merged. Should tablets have it, too?')
    expect(await leave()).toEqual(OPEN)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['it has answered', () => says('It already does that.')],
    ['its pull request is ready', async () => { await world.openPull(); await says(READY) }],
    ['that’s merged', async () => { await world.openPull(); await world.finishChecks('success'); await world.sign() }],
    ['that’s closed', async () => { await world.openPull(); world.pull!.state = 'closed'; await look() }],
    ['it has answered what was written after the merge', async () => { await world.openPull(); await world.finishChecks('success'); await world.sign(); await write(OWNER, 'thanks!'); await world.session({seen: 99}); pass(1); await says('You’re welcome.') }],
  ])('isn’t said once %s', async (_, happens) => {
    await happens()
    expect(await leave()).toEqual([])
  })

  it('isn’t said again when GitHub’s notices wake it, and never that it’s back', async () => {
    const words = await posted(async () => {
      for (let i = 0; i < 3; i++) {
        await world.session({state: 'leaving'})
        pass(20)
        await world.session()
        pass(20)
      }
    })
    expect(words).toEqual(ENDED)
  })

  it('is told to whoever writes later while the request isn’t done', async () => {
    await world.openPull()
    await says(READY)
    await leave()
    expect(await posted(() => write(OWNER, 'and on tablets?'))).toEqual([[expect.stringContaining('Nobody has read that'), [OWNER]]])
  })
})

it.each([['merged', async () => { await world.finishChecks('success'); await world.sign() }], ['closed', async () => { world.pull!.state = 'closed'; await look() }]])('whoever writes in the thread of a change that’s %s sees once that nobody reads it any more, without a sound', async (_, happens) => {
  await world.openPull()
  await happens()
  expect(await posted(() => write(OWNER, 'nice')), 'the session is there').toEqual([])
  await world.session({seen: 99})
  await says('Thanks.')
  pass(20)
  await world.session({seen: 99, state: 'leaving'})
  const LEFT = [expect.stringMatching(/^My session here has ended, so nobody reads this.*“@Claude …”/), []]
  expect(await posted(() => write(OWNER, 'and on tablets?'))).toEqual([LEFT])
  expect(world.last().content.msgtype).toBe('m.notice')
  expect(await posted(async () => { await write(OWNER, 'thanks'); await write(OWNER, 'stop') })).toEqual([])
  await write(OWNER, '@Claude and on tablets')
  expect(world.briefs).toHaveLength(2)
})

it('and not after somebody’s “stop”, or if they answer somebody else', async () => {
  await world.openPull()
  await write(OWNER, 'stop')
  world.pull!.state = 'closed'
  await look()
  await world.session({state: 'leaving'})
  pass(20)
  expect(await posted(() => write(OWNER, 'what a pity'))).toEqual([])
})

it('a friend hears the answer to what they asked, also after the session had said that it’s at it', async () => {
  await write(FRIEND, 'on tablets, too?')
  await world.session({seen: 99})
  pass(1)
  await says('I’m trying that.', {}, {goes_on: true})
  pass(1)
  expect(await posted(() => says('Yes, there too.'))).toEqual([['│ Yes, there too.', [OWNER, FRIEND]]])
})

it('a question at the end of long words that come as what it’s doing isn’t cut off', async () => {
  expect(await posted(() => world.session({doing: `${'It’s all done. '.repeat(30)}\n\nIn bold, too?`, asked: true}))).toEqual([['│ In bold, too?', []]])
})

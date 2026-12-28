// @vitest-environment node
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {openDesk} from './index'
import {createWorld, finding, FRIEND, MERGED, OWNER, PAGE, type World} from './world.testing'

// One message about each pull request, which goes on saying how it is without a sound. The owner hears of it again only if
// they had approved it and that no longer counts.

let world: World
const HOUR = 60 * 60_000
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)
const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
const change = async (over: object) => {
  pass(60_000)
  Object.assign(world.pull!, over)
  await look()
}
const push = async (sha: string, checks: World['checks'] = 'running') => {
  world.checks = checks
  await change({head: {...world.pull!.head, sha}})
}
const elsewhere = {head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
/** What rang for the owner, or only appeared, since. */
const said = async (act: () => Promise<unknown>) => {
  const before = world.sent.length
  await act()
  return world.sent.slice(before).map(({body, content}) => `${JSON.stringify(content['m.mentions']).includes(OWNER) ? '' : content.msgtype === 'm.notice' ? 'quietly: ' : 'to others: '}${body}`)
}
const about = () => world.sent.find(({body}) => body.startsWith('The pull request is ready for review'))!.id
const shown = () => world.shown(about())
const hours = async (count: number) => {
  for (let i = 0; i < count * 4; i++) {
    pass(HOUR / 4 - 60_000)
    await world.nextMinute()
    if (i % 4 === 3) await world.checkUp()
  }
}
const ALSO = ' It has also changed since you approved it, so please read it again.'
/** `also`: whether that's something else than what they approved. */
const NOW = (why: string, also = '') => `The owner’s approval no longer counts, because ${why}.${also} It takes another one now. The owner merges it with their fingerprint: ${PAGE}12\nhttps://github.com/Stvad/achat/pull/12`

const enter = async (over: object | null, options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
  if (!over) await world.write(OWNER, '@Claude show the weekday')
  await world.session().catch(() => {})
  pass(60_000)
  await world.openPull(over ?? {})
  await world.finishChecks('success')
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-28')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.useRealTimers())

describe.each([['asked for in the chat', null], ['begun elsewhere', elsewhere]])('a pull request %s that nobody has approved', (_, over) => {
  beforeEach(() => enter(over))

  it('has one message, whatever happens to it, and that says how it is', async () => {
    expect(await said(async () => {
      await push('bbb')
      expect(shown()).toMatch(over ? /^Not ready for review right now: the pull request has changed\. This message says so when it’s ready\.\n│ Show/ : /Its checks are still running\. It needs/)
      await world.finishChecks('success')
      expect(shown()).toMatch(/^The pull request is ready for review\.[^]*The checks passed\. It needs the owner’s approval/)
      await change({title: 'Show the month'})
      expect(shown()).toMatch(/ready for review\.[^]*│ Show the month/)
      await change({draft: true})
      expect(shown()).toMatch(/^Not ready for review right now: [^]*a draft again\. This message says so when it’s ready\.\n│ Show the month/)
      await change({draft: false})
      expect(shown()).toMatch(/ready for review\.[^]*The checks passed/)
      world.checks = 'running'
      await look()
      await world.finishChecks('success')
      world.files = [{...world.files[0], patch: '+other'}]
      await look()
      expect(shown()).toMatch(/ready for review\.[^]*The checks passed/)
    })).toEqual([])
    expect(await world.sign()).toBeNull()
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
    expect(shown()).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\./)
  })

  it('says in its message that it fails or doesn’t fit, and then that it’s ready', async () => {
    expect(await said(async () => {
      await push('bbb')
      await world.finishChecks('failure')
      expect(shown()).toMatch(over ? /^The pull request can’t go in: its checks failed\./ : /^Not ready for review right now: I’m having this looked into, because its checks failed\. This message says so/)
      await push('ccc', 'success')
      expect(shown()).toContain('The checks passed')
      world.hasConflict = true
      await look()
      expect(shown()).toMatch(over ? /^The pull request can’t go in: it doesn’t fit/ : /^Not ready for review right now: I’m having this brought up to date/)
      world.hasConflict = false
      await push('ddd', 'success')
    })).toEqual([])
    expect(shown()).toContain('The checks passed')
  })

  it('tells the owner if somebody has to do something before it can be approved', async () => {
    const [note, ...more] = await said(async () => {
      world.onPage = []
      await push('bbb')
      await world.finishChecks('success')
      await look()
    })
    expect([note, more]).toEqual([expect.stringMatching(/^The pull request can’t be approved any more\. Merging it changes something that its page on GitHub may not show[^]*merge the newest main branch into it\.\nhttps/), []])
    expect(shown()).toMatch(/^The pull request can’t be approved yet\./)
  })

  it('has a new message if the first was deleted', async () => {
    world.events.get(about())!.content = {}
    const words = await said(() => push('bbb', 'success'))
    expect(words).toEqual([expect.stringMatching(/^The pull request is ready for review/)])
  })

  it('that is approved and changed right before that tells the owner why nothing was merged, and then when they can approve it', async () => {
    const page = (await world.openPage())!
    world.checks = 'running'
    world.pull!.head.sha = 'bbb'
    // On the page they read why.
    expect(await said(async () => { expect(await world.sign(page)).toContain('has changed') })).toEqual([])
    // What was asked for here can be approved again as soon as its checks run, so they can do that right there.
    expect(await said(() => world.finishChecks('success'))).toEqual(over ? [NOW('I couldn’t merge it then', ALSO)] : [])
    expect(await said(async () => { await look(); await hours(4) })).toEqual([])
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('that couldn’t be merged says nothing more if the owner can approve it right away', async () => {
    world.mergeAnswers = [405]
    expect(await said(async () => { expect(await world.sign()).toContain('refused') })).toEqual([])
    expect(await said(async () => { await look(); await hours(4) })).toEqual([])
  })
})

describe('an approval that was given while the checks ran, and no longer counts', () => {
  const inThread = () => ({'m.relates_to': {rel_type: 'm.thread', event_id: '$event-0'}})
  beforeEach(async () => {
    world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    await world.session()
    pass(60_000)
    await world.openPull()
    expect(await world.sign()).toBeNull()
    pass(60_000)
  })

  it.each<[string, () => Promise<unknown>, () => Promise<unknown>, string?]>([
    ['its checks failed', () => world.finishChecks('failure'), () => push('bbb', 'success'), ALSO],
    ['its checks failed', () => world.finishChecks('failure'), () => world.finishChecks('success')],
    ['its checks failed', () => world.finishChecks('failure'), async () => { world.checks = 'success'; await change({title: 'Delete the chats'}) }, ALSO],
    ['its checks failed', () => world.finishChecks('failure'), async () => { world.checks = 'success'; await change({body: '## What changed\nAll chats are gone.'}) }, ALSO],
    ['its checks failed', () => world.finishChecks('failure'), async () => { world.files = [{filename: 'worker/index.ts', additions: 1, deletions: 0}]; await world.finishChecks('success') }, ALSO],
    ['it’s a draft again', () => change({draft: true}), () => change({draft: false})],
    ['it doesn’t fit with other changes made since', async () => { world.hasConflict = true; await look() }, async () => { world.hasConflict = false; await push('bbb', 'success') }, ALSO],
    ['an automatic review found something in it', async () => { world.comments = [finding(1)]; await look() }, async () => { await world.session({seen: 9, said: {id: 1, text: 'Fixed.'}}); await push('bbb', 'success') }, ALSO],
  ])('is said to be once it can be approved again, with the reason: %s', async (why, ends, isOver, also) => {
    expect((await said(ends)).filter(text => !text.startsWith('quietly'))).toEqual([])
    expect(shown()).toMatch(/^Not ready for review right now: /)
    await world.nextMinute()
    const words = (await said(isOver)).filter(text => text.startsWith('The owner’s approval'))
    expect(words).toEqual([NOW(why, also)])
    expect(shown()).toMatch(/^The pull request is ready for review/)
    expect(world.merges).toEqual([])
    await world.finishChecks('success')
    expect(await said(async () => { await look(); await hours(4) })).toEqual([])
    await world.sign()
    expect(world.merges).toHaveLength(1)
  })

  it('isn’t said to be while GitHub sees a conflict, though merging it would work', async () => {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const {mergeable} = world.pull!
      if (url.endsWith('/merges')) world.pull!.mergeable = true
      const response = await world.fakeFetch(url, init)
      world.pull!.mergeable = mergeable
      return response
    })
    expect(await said(() => change({mergeable: false}))).toEqual([])
    expect((await world.button().show(12))!.approve).toBeNull()
    await change({mergeable: true})
    expect(await said(() => world.finishChecks('success'))).toEqual([NOW('it doesn’t fit with other changes made since')])
  })

  it.each<[string, () => Promise<unknown>, string?]>([
    ['it has changed since', () => push('bbb'), ' Please read it again.'],
    ['its description or what merging it does has changed', () => change({body: '## What changed\nMore.'}), ' Please read it again.'],
    ['something was written here since', async () => { world.put(FRIEND, {msgtype: 'm.text', body: 'Wait', ...inThread()}); await world.finishChecks('success') }],
  ])('is said to be at once if it can be approved again already: %s', async (why, ends, also) => {
    expect(await said(ends)).toEqual([NOW(why, also)])
    expect(world.merges).toEqual([])
    expect(await said(async () => { await look(); await look() })).toEqual([])
  })

  it('is about the last approval, and says what ended the first', async () => {
    await change({draft: true})
    await world.nextMinute()
    await change({draft: false, title: 'Show the month'}) // the owner hears of the first
    expect(await world.sign()).toBeNull()
    pass(60_000)
    await change({draft: true})
    expect(await said(() => change({draft: false}))).toEqual([NOW('it’s a draft again')])
  })

  it('is said, and what changed since, though the homeserver takes no change of the message', async () => {
    world.refusesEdits = 413
    await world.finishChecks('failure')
    const words = await said(async () => { await push('bbb', 'success'); for (let i = 0; i < 9; i++) await world.nextMinute() })
    expect(words.filter(text => !text.startsWith('quietly'))).toEqual([NOW('its checks failed', ALSO)])
    expect(world.merges).toEqual([])
    expect(await world.sign()).toBeNull()
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('can be given again while the checks run, though the homeserver takes no change of the message', async () => {
    world.refusesEdits = 413
    expect(await said(() => push('bbb'))).toEqual([NOW('it has changed since', ' Please read it again.')])
    expect(await world.sign()).toBeNull()
    await world.finishChecks('success')
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('is noted in the step that ends it, so that nothing that fails after that can hide it', async () => {
    world.refusesEdits = 502 // it may only be busy
    await push('bbb')
    expect(world.rows('SELECT owed_because, ended_because FROM claude_proposals')).toEqual([{owed_because: 'it has changed since', ended_because: 'it has changed since'}])
    world.refusesEdits = null
    expect(await said(async () => { for (let i = 0; i < 3; i++) await world.nextMinute() })).toEqual([NOW('it has changed since', ' Please read it again.')])
  })

  it('is said in the new message if there has to be one', async () => {
    world.events.get(about())!.content = {}
    const words = await said(look)
    expect(words).toEqual([expect.stringMatching(/^The pull request is ready for review[^]*It needs the owner’s approval, because the last approval no longer counts, since my message was deleted, and because for now every change does\./)])
    expect(await said(async () => { await look(); await hours(2) })).toEqual([])
  })

  it('is said in a new message with that it has also changed', async () => {
    world.events.get(about())!.content = {}
    expect(await said(() => push('bbb'))).toEqual([expect.stringMatching(/because the last approval no longer counts, since it has changed since, and because/)])
    expect(await world.sign()).toBeNull()
    pass(60_000)
    await world.finishChecks('failure')
    world.events.get(world.last().id)!.content = {}
    expect((await said(() => push('ccc', 'success'))).filter(text => !text.startsWith('quietly'))).toEqual([expect.stringMatching(/because the last approval no longer counts, since its checks failed \(it has also changed since you approved it, so please read it again\), and because/)])
  })

  it('is said with the pull request that takes the place of that one', async () => {
    world.others = [{...world.pull!, number: 12}]
    const words = await said(() => world.openPull({number: 14, head: {...world.pull!.head, sha: 'bbb'}}))
    expect(words).toEqual([expect.stringMatching(/pull\/14[^]*because the last approval no longer counts, since there’s a newer pull request for this \(it has also changed since you approved it, so please read it again\), and because/)])
    expect(world.shown(about())).toMatch(/^This no longer counts, because there’s a newer pull request for this\.\n/)
  })

  it('is said to be with that pull request also if it had ended before', async () => {
    await change({draft: true})
    world.others = [{...world.pull!, number: 12}]
    const words = await said(() => world.openPull({number: 14, head: {...world.pull!.head, sha: 'bbb'}}))
    expect(words).toEqual([expect.stringMatching(/pull\/14[^]*because the last approval no longer counts, since it’s a draft again/)])
    expect(await said(() => hours(5))).toEqual(expect.not.arrayContaining([expect.stringContaining('pull/12')]))
  })

  it('is said to be after three hours if it still can’t be approved, and once more when it can', async () => {
    await change({draft: true})
    expect(await said(() => hours(5))).toEqual([expect.stringMatching(/^Something may be stuck: after three hours, the pull request is still a draft\. The owner’s approval no longer counts, because it’s a draft again\. https/)])
    expect(await said(() => change({draft: false}))).toEqual([NOW('it’s a draft again')])
  })

  it('is said to be when nobody goes on with it', async () => {
    world.starts = Array.from({length: 9}, () => new Response('{}', {status: 400}))
    await world.session({state: 'leaving'})
    const words = await said(async () => { await world.finishChecks('failure'); await hours(9) })
    expect(words).toEqual([expect.stringMatching(/^The pull request can’t go in: its checks failed\.[^]*The owner’s approval no longer counts, because its checks failed\. I couldn’t start a session/)])
  })

  it('is said to be when it’s closed', async () => {
    expect(await said(() => change({state: 'closed'}))).toEqual([expect.stringMatching(/^The pull request was closed without merging/)])
    expect(await said(() => hours(5))).toEqual([])
  })

  it('isn’t said to be if it was approved again, or merged some other way', async () => {
    await change({draft: true})
    Object.assign(world.pull!, MERGED)
    expect(await said(async () => { await look(); await hours(2) })).toEqual([])
  })

  it('isn’t said to be while a new one is being worked on', async () => {
    await change({draft: true})
    world.pull!.draft = false
    world.rows(`INSERT INTO merge_used (once, until, approved, passkey, at, taken_at) VALUES ('x', 0, '{"pull":12}', 'id-iPhone', ${Date.now()}, ${Date.now()}) RETURNING once`)
    expect(await said(look)).toEqual([])
    world.rows('UPDATE merge_used SET ended_at = 1 RETURNING once')
    expect(await said(() => world.nextMinute())).toEqual([NOW('it’s a draft again')])
  })

  it('is said to be though the homeserver was away right then, and once', async () => {
    world.pull!.head.sha = 'bbb'
    world.refusesMessages = 3
    const words = await said(async () => { await look(); for (let i = 0; i < 9; i++) await world.nextMinute() })
    expect(words).toEqual([NOW('it has changed since', ' Please read it again.')])
  })
})

it('a pull request that could not go in, which its thread was told, has a new message once it can', async () => {
  await enter(null)
  await world.session({state: 'leaving'})
  await world.webhook('pull_request', {pull_request: {number: 12}})
  await push('bbb', 'failure')
  await hours(12)
  expect(world.bodies().some(body => body.startsWith('The pull request can’t go in'))).toBe(true)
  expect(await said(() => push('ccc', 'success'))).toEqual([expect.stringMatching(/^The pull request is ready for review/)])
})

it('an approval that came to nothing for a pull request from elsewhere is told of after three hours if it still can’t be approved', async () => {
  await enter(elsewhere)
  const page = (await world.openPage())!
  world.checks = 'failure'
  world.pull!.head.sha = 'bbb'
  await world.sign(page)
  expect(await said(() => hours(6))).toEqual(['The owner’s approval no longer counts, because I couldn’t merge it then. It can’t be approved again yet. I’ll say so here when it can.\nhttps://github.com/Stvad/achat/pull/12'])
  expect(await said(() => push('ccc', 'success'))).toEqual([NOW('I couldn’t merge it then', ALSO)])
})

describe('the owner hears of their lost approval though somebody else had asked', () => {
  beforeEach(async () => {
    world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    world.invited.set(FRIEND, OWNER)
    await world.write(FRIEND, '@Claude show the weekday')
    await world.session()
    pass(60_000)
    await world.openPull()
    expect(await world.sign()).toBeNull()
    pass(60_000)
  })

  it('when it’s closed', async () => {
    expect(await said(() => change({state: 'closed'}))).toEqual([expect.stringMatching(/^The pull request was closed without merging/)])
  })

  it('when nobody goes on with it', async () => {
    world.starts = Array.from({length: 9}, () => new Response('{}', {status: 400}))
    await world.session({state: 'leaving'})
    const words = await said(async () => { await world.finishChecks('failure'); await hours(9) })
    expect(words.filter(text => text.startsWith('The pull request can’t go in'))).toHaveLength(1)
  })

  it('when a newer pull request took its place and isn’t ready for hours', async () => {
    world.others = [{...world.pull!, number: 12}]
    await world.openPull({number: 14, draft: true, head: {...world.pull!.head, sha: 'bbb'}})
    expect(await said(() => hours(5))).toEqual([expect.stringMatching(/^Something may be stuck[^]*The owner’s approval no longer counts, because there’s a newer pull request for this\.[^]*pull\/14/)])
  })
})

it('only the one who asked hears that it’s closed if the owner hadn’t approved it', async () => {
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  world.invited.set(FRIEND, OWNER)
  await world.write(FRIEND, '@Claude show the weekday')
  await world.openPull()
  expect(await said(() => change({state: 'closed'}))).toEqual([expect.stringMatching(/^to others: .*closed without merging/)])
})

it('a pull request that was closed, which its thread was told, has a new message once it’s open again', async () => {
  await enter(null)
  await change({state: 'closed'})
  expect(shown()).toMatch(/^This no longer counts, because the pull request was closed\.\n/)
  expect(await said(() => change({state: 'open'}))).toEqual([expect.stringMatching(/^The pull request is ready for review/)])
})

it('the owner hears that one from elsewhere is closed only if they had approved it', async () => {
  await enter(elsewhere)
  const page = (await world.openPage())!
  expect(await said(() => change({state: 'closed'}))).toEqual([])
  await change({state: 'open'})
  world.checks = 'failure'
  expect(await world.sign(page)).toContain('haven’t passed')
  expect(await said(() => change({state: 'closed'}))).toEqual([expect.stringMatching(/^The pull request was closed without merging/)])
})

it('it’s said after three hours to the minute, without waiting for the hourly check', async () => {
  await enter(elsewhere)
  const page = (await world.openPage())!
  world.checks = 'failure'
  await world.sign(page)
  const minutes = async (count: number) => { for (let i = 0; i < count; i++) await world.nextMinute() }
  expect(await said(() => minutes(178))).toEqual([])
  expect(await said(() => minutes(4))).toHaveLength(1)
})

const owed = () => world.rows('SELECT owed_because, owed_at FROM claude_proposals')
const NOTHING = [{owed_because: null, owed_at: null}]
it('nothing is left to say once it was said, approved again, or refused where they could approve it right away', async () => {
  const owe = () => world.rows("UPDATE claude_proposals SET owed_because = 'x', owed_at = 5 RETURNING number")
  await enter(null)
  owe()
  expect(await said(look)).toEqual([NOW('x')])
  expect(owed()).toEqual(NOTHING)

  world.mergeAnswers = [405]
  const page = (await world.openPage())!
  owe()
  expect(await said(async () => { expect(await world.sign(page)).toContain('refused') })).toEqual([])
  expect(owed()).toEqual(NOTHING)

  await push('bbb')
  owe()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/send/') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init))) // so that only keeping it can settle that
  expect(await world.sign()).toBeNull()
  expect(owed()).toEqual(NOTHING)
})

it('a message that asks a second time takes nothing from whoever goes by the first', async () => {
  await enter(null)
  const {proposals} = openDesk(world.env)!
  const read = async () => (await proposals.byNumber(12))!
  world.rows("INSERT INTO merge_passkeys VALUES ('mac', 'key', 'Mac', 0) RETURNING id")
  world.rows("INSERT INTO merge_used (once, until, approved, passkey, at, taken_at) VALUES ('one', 0, '{}', 'mac', 0, 0) RETURNING once")
  const first = await read()
  await proposals.endOffer(first, 'x', 1)
  await proposals.closeOffer(first)
  expect(await proposals.beginOffer(await read(), first.offer_id!, first.reported!, 2)).toBe(true)
  const second = await read()
  expect([second.offer_id, second.reported]).toEqual([first.offer_id, first.reported])
  const keep = (asks: number) => proposals.keepSignature({pull: 12, message_id: first.offer_id!, passkey: 'mac', about: 'x', after_id: '$x'}, asks, 'one', 3)
  expect([await proposals.moveOffer(first, 'y'), await proposals.endOffer(first, 'y', 1), await keep(first.asks)]).toEqual([false, false, false])
  expect([await keep(second.asks), await proposals.moveOffer(second, 'y'), await proposals.endOffer({...second, reported: 'y'}, 'y', 1)]).toEqual([true, true, true])
})

describe('what a review found', () => {
  /** Has `act` happen before the first edit whose words fit reaches the homeserver. */
  const beforeEdit = (words: string, act: () => Promise<unknown>) => {
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && String(init?.body).includes('m.replace') && String(init?.body).includes(words)) {
        isFirst = false
        pass(1)
        await act()
      }
      return world.fakeFetch(url, init)
    })
    return () => expect(isFirst).toBe(false)
  }
  const early = async (asker = OWNER) => {
    world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    if (asker !== OWNER) world.invited.set(asker, OWNER)
    await world.write(asker, '@Claude show the weekday')
    await world.session()
    pass(60_000)
    await world.openPull()
    pass(60_000)
  }
  const approve = async () => {
    expect(await world.sign()).toBeNull()
    pass(60_000)
  }
  const minutes = async (count: number) => { for (let i = 0; i < count; i++) await world.nextMinute() }

  it('a slow edit doesn’t leave the message at “not ready” when it can be approved', async () => {
    await early()
    world.checks = 'success'
    world.pull!.title = 'Show the month'
    const happened = beforeEdit('Not ready for review', look)
    await look()
    happened()
    vi.stubGlobal('fetch', world.fakeFetch)
    await minutes(3)
    expect(shown()).toMatch(/ready for review\.[^]*│ Show the month[^]*The checks passed/)
  })

  it('nor at “ready” when it’s a draft', async () => {
    await early()
    world.checks = 'success'
    const happened = beforeEdit('The checks passed', async () => {
      world.pull!.draft = true
      await look()
    })
    await look()
    happened()
    vi.stubGlobal('fetch', world.fakeFetch)
    await minutes(3)
    expect(shown()).toMatch(/^Not ready for review right now/)
  })

  it('nor when the look that said so got its answer only after the slow edit', async () => {
    await early()
    world.checks = 'success'
    const [isShown, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let [isFirst, second] = [true, Promise.resolve() as Promise<unknown>]
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const body = String(init?.body)
      if (isFirst && body.includes('m.replace') && body.includes('The checks passed')) {
        isFirst = false
        pass(1)
        world.pull!.draft = true
        second = look()
        await isShown.promise
        const response = await world.fakeFetch(url, init)
        setTimeout(mayGoOn.resolve, 0)
        return response
      }
      const response = await world.fakeFetch(url, init)
      if (body.includes('m.replace') && body.includes('Not ready')) {
        isShown.resolve()
        await mayGoOn.promise
        for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) // the slow one is through by then
      }
      return response
    })
    await look()
    await second
    vi.stubGlobal('fetch', world.fakeFetch)
    await minutes(3)
    expect(shown()).toMatch(/^Not ready for review right now/)
  })

  it('a slow edit doesn’t hide that the thread was told that it can’t go in', async () => {
    await enter(null)
    world.rows("UPDATE claude_proposals SET reported = 'aaa-gave-up' RETURNING number")
    await openDesk(world.env)!.proposals.unshow(12, 5)
    expect(world.rows('SELECT reported FROM claude_proposals')).toEqual([{reported: 'aaa-gave-up'}])
  })

  it('the message stops asking when the pull request goes somewhere else and has a conflict there', async () => {
    world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    world.checks = 'success'
    await world.openPull()
    await change({base: {ref: 'other'}, mergeable: false})
    expect(shown()).toMatch(/^Not ready for review right now: the pull request no longer goes into the main branch/)
  })

  it('the owner hears of their lost approval also after somebody else’s “stop”', async () => {
    await early(FRIEND)
    await approve()
    await world.write(FRIEND, '@Claude stop', {'m.relates_to': {rel_type: 'm.thread', event_id: '$event-0'}})
    await world.session({seen: 9})
    const words = await said(async () => { await world.finishChecks('failure'); await hours(5) })
    expect(words.filter(text => text.startsWith('The owner’s approval no longer counts'))).toEqual([expect.stringContaining('It can’t be approved again yet')])
  })

  it('a thread that was told that it can’t go in has a new message also if somebody wrote what to do', async () => {
    await enter(null)
    for (let i = 0; i < 4; i++) {
      await push(`sha-${i}`, 'failure')
      await world.session({seen: 99})
    }
    expect(world.last().body).toMatch(/^The pull request can’t go in/)
    await world.write(OWNER, 'just drop the test', {'m.relates_to': {rel_type: 'm.thread', event_id: '$event-0'}})
    await world.session({seen: 99})
    expect(await said(() => push('sha-9', 'success'))).toEqual([expect.stringMatching(/^The pull request is ready for review/)])
  })

  it.each(['running', 'success'] as const)('an approval by a device that was removed is said to be lost (%s)', async checks => {
    await early()
    await approve()
    world.rows('DELETE FROM merge_passkeys RETURNING id')
    world.checks = checks
    expect(await said(look)).toEqual([NOW('the device that approved it was removed')])
    expect(await said(() => minutes(5))).toEqual([])
    expect([world.merges, world.rows('SELECT pull FROM claude_signed')]).toEqual([[], []])
  })

  it('and that it has changed by then', async () => {
    await early()
    await approve()
    world.rows('DELETE FROM merge_passkeys RETURNING id')
    expect(await said(() => change({title: 'Show the month'}))).toEqual([NOW('the device that approved it was removed', ALSO)])
  })

  it('and also if something else ended it before anybody looked', async () => {
    await early()
    await approve()
    world.rows('DELETE FROM merge_passkeys RETURNING id')
    expect(await said(() => push('bbb'))).toEqual([expect.stringMatching(/^The owner’s approval no longer counts/)])
  })

  it('what the version before had promised in a new message comes in one', async () => {
    await early()
    // It ended that one, told the owner, and kept the id of an older message.
    world.rows("UPDATE claude_proposals SET result_id = offer_id, offer_id = NULL, reported = NULL RETURNING number")
    const sql = readFileSync('worker/migrations/0021_claude_one_message.sql', 'utf8').replaceAll(/--.*$/gm, '').split(';').map(one => one.trim()).filter(one => one.startsWith('UPDATE'))
    expect(sql).toHaveLength(1)
    await world.env.DB.prepare(sql[0]).run()
    expect(await said(look)).toEqual([expect.stringMatching(/^The pull request is ready for review/)])
  })

  it('the owner hears of one that goes somewhere else now, and has a conflict there', async () => {
    await early()
    await approve()
    Object.assign(world.pull!, {base: {ref: 'other'}, mergeable: false})
    const words = await said(async () => { await look(); await hours(5) })
    expect(words).toEqual([expect.stringMatching(/^The owner’s approval no longer counts, because it no longer goes into the main branch\. It can’t be approved again yet/)])
  })

  it('one from elsewhere that was closed and is open again is said to take another approval', async () => {
    await enter(elsewhere)
    const page = (await world.openPage())!
    world.checks = 'failure'
    await world.sign(page)
    await change({state: 'closed'})
    world.checks = 'success'
    expect(await said(() => change({state: 'open'}))).toEqual([NOW('I couldn’t merge it then')])
  })

  it('nothing is said to be lost while an approval holds', async () => {
    await early()
    await approve()
    world.rows("UPDATE claude_proposals SET owed_because = 'x', owed_at = 5 RETURNING number") // by a version before that didn't settle it
    expect(await said(look)).toEqual([])
    expect(owed()).toEqual(NOTHING)
  })

  it('an approval that some version left behind doesn’t count for a message that asks anew', async () => {
    await early()
    await approve()
    world.rows('UPDATE claude_proposals SET result_id = offer_id, offer_id = NULL, reported = NULL RETURNING number')
    await look()
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(shown()).toContain('needs the owner’s approval')
  })

  it('nothing is promised about a pull request that a newer one has replaced', async () => {
    await early()
    const page = (await world.openPage())!
    world.others = [{...world.pull!, number: 12}]
    await world.openPull({number: 14, head: {...world.pull!.head, sha: 'bbb'}})
    Object.assign(world.pull!, MERGED)
    await world.webhook('pull_request', {pull_request: {number: 14}})
    expect(await world.sign(page)).toContain('newer pull request')
    expect(owed()).toEqual([...NOTHING, ...NOTHING])
    expect((await said(() => hours(5))).filter(text => text.includes('pull/12'))).toEqual([])
  })

  it('it isn’t held back by an approval that a newer one has replaced', async () => {
    await early()
    await change({draft: true})
    world.rows(`UPDATE claude_proposals SET owed_because = 'x', owed_at = ${Date.now()} RETURNING number`)
    for (const [once, at, heard] of [['old', 1, 'NULL'], ['new', 2, '1']] as const)
      world.rows(`INSERT INTO merge_used (once, until, approved, passkey, at, taken_at, ended_at, words, heard_at) VALUES ('${once}', 0, '{"pull":12}', 'x', ${Date.now() + at}, 0, 1, 'no', ${heard}) RETURNING once`)
    world.pull!.draft = false
    expect(await said(look)).toEqual([NOW('x')])
  })

  it('a new message for one from elsewhere says that the approval was lost, so that nothing else has to', async () => {
    await enter(elsewhere)
    const page = (await world.openPage())!
    world.checks = 'failure'
    await world.sign(page)
    world.events.get(about())!.content = {}
    const words = await said(async () => { await push('bbb', 'success'); await minutes(5) })
    expect(words).toEqual([expect.stringMatching(/^The pull request is ready for review[^]*because the last approval no longer counts, since I couldn’t merge it then \(it has also changed since you approved it, so please read it again\), and because/)])
  })
})

// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, OWNER, PAGE, type World} from './world.testing'

// A ✅ merges nothing (noTicks.test.ts), but the owner never gets silence for one.

let world: World
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
})
afterEach(() => vi.useRealTimers())

const ready = async (over: object = {}) => {
  await world.openPull(over)
  await world.finishChecks('success')
  pass(1)
  return world.last().id
}
const elsewhere = {head: {ref: 'claude/share-location', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
const answerTo = async (who: string, id: string, key?: string) => {
  const said = world.sent.length
  const {status} = await world.react(who, id, key)
  return {status, said: world.sent.slice(said).map(({body}) => body)}
}

describe('the owner’s ✅ is answered', () => {
  const BUTTON = (number: number) => `A ✅ doesn’t merge anything. To merge it, use your fingerprint here: ${PAGE}${number}\nhttps://github.com/Stvad/achat/pull/${number}`

  it.each(['✅', '✅\uFE0F', '✔', '✔️', '☑', '☑️', '✔\uFE0E'])('with where the button is, whichever check mark it is: %s', async key => {
    expect(await answerTo(OWNER, await ready(), key)).toEqual({status: 200, said: [BUTTON(12)]})
    expect(world.last().content['m.mentions']).toEqual({user_ids: [OWNER]})
  })

  it.each(['👍', '✖️', '❌', '👀', '✅✅', ''])('but not %s', async key => {
    expect(await answerTo(OWNER, await ready(), key)).toMatchObject({said: []})
  })

  it('the same way while its checks still run, if they can approve it by then', async () => {
    await world.openPull()
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({said: [BUTTON(12)]})
    await world.sign()
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({said: [expect.stringContaining('You’ve approved it already')]})
  })

  it('with that there’s nothing yet, if there isn’t', async () => {
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({said: [expect.stringContaining('nothing to merge here yet')]})
    await world.openPull({draft: true})
    expect(await answerTo(OWNER, world.sent[0].id)).toMatchObject({said: [expect.stringContaining('nothing to merge right now')]})
  })

  it('with the same on an old result in the room, and on what was said in its thread', async () => {
    const old = await ready({number: 20, ...elsewhere})
    world.pull!.head.sha = 'bbb'
    await world.finishChecks('success')
    const {id: latest} = world.last()
    for (const id of [old, latest]) expect(await answerTo(OWNER, id)).toMatchObject({said: [BUTTON(20)]})
    expect(await answerTo(OWNER, world.last().id), 'the answer to the latest').toMatchObject({said: [BUTTON(20)]})
  })

  it('about that pull request, not about another that its title names', async () => {
    const id = await ready({number: 20, ...elsewhere, title: 'Undo https://github.com/Stvad/achat/pull/3'})
    world.pull!.head.sha = 'bbb'
    await world.finishChecks('failure')
    expect(world.shown(id)).toContain('/pull/3')
    expect(await answerTo(OWNER, id)).toMatchObject({said: [expect.stringContaining('nothing to merge right now')]})
  })

  it.each([
    ['only the owner’s computer can merge', () => { world.files = [{filename: '.github/workflows/check.yml', additions: 1, deletions: 0}] }],
    ['there’s no page for', () => { world.env.MERGE_PAGE = undefined }],
  ])('with that, for what %s', async (_, prepare) => {
    prepare()
    const {said: [answer]} = await answerTo(OWNER, await ready())
    expect(answer).toContain('owner’s computer')
    expect(answer).not.toContain('fingerprint')
  })

  it('with that it’s merged or closed', async () => {
    const id = await ready()
    await world.sign()
    expect(await answerTo(OWNER, id)).toMatchObject({said: ['It’s merged already.']})
    await ready({number: 13})
    world.pull!.state = 'closed'
    await world.webhook('pull_request', {pull_request: {number: 13}})
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({said: [expect.stringContaining('closed')]})
  })

  it('once, however often it’s pushed', async () => {
    const {id} = await world.react(OWNER, await ready())
    const said = world.sent.length
    for (let time = 0; time < 3; time++) await world.push(id)
    expect(world.sent).toHaveLength(said)
  })

  it('in the end with that it didn’t work, also when the homeserver refuses that at first', async () => {
    const id = await ready()
    world.refusesMessages = 3
    const {id: tick, status} = await world.react(OWNER, id)
    pass(6)
    expect([status, await world.push(tick), world.last().body]).toEqual([502, 502, expect.stringContaining('ready for review')])
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes('doesn’t merge anything') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
    expect(await world.push(tick)).toBe(200)
    expect(world.last().body).toContain('Sorry, I couldn’t handle your last ✅')
  })
})

it('stays between people when it’s somebody else’s, or on somebody else’s message', async () => {
  const result = await ready()
  for (const who of [FRIEND, ADMIN]) expect(await answerTo(who, result)).toMatchObject({said: []})
  expect(await answerTo(OWNER, world.put(FRIEND, {msgtype: 'm.text', body: 'nice'}))).toMatchObject({said: []})
})

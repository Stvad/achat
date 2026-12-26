// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, OWNER, type World} from './world.testing'

// Whoever may approve never gets silence for it.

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

describe('an approval', () => {
  it.each(['✅', '✅\uFE0F', '✔', '✔️', '☑', '☑️', '✔\uFE0E'])('can be any check mark: %s', async key => {
    await world.react(OWNER, await ready(), key)
    expect(world.merges).toHaveLength(1)
  })

  it.each(['👍', '✖️', '❌', '👀', '✅✅', ''])('isn’t %s', async key => {
    expect(await answerTo(OWNER, await ready(), key)).toMatchObject({said: []})
    expect(world.merges).toEqual([])
  })

  it('gets a 👀 before we ask GitHub anything', async () => {
    const id = await ready()
    const asked: string[] = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com') || (init?.method === 'PUT' && url.includes('m.reaction'))) asked.push(url)
      return world.fakeFetch(url, init)
    })
    await world.react(ADMIN, id)
    expect(asked[0]).toContain('m.reaction')
    expect(world.reactions).toEqual([{target: id, key: '👀'}])
  })

  it('isn’t held up when that doesn’t work', async () => {
    const id = await ready()
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (init?.method === 'PUT' && url.includes('m.reaction') ? Promise.reject(new Error('away')) : world.fakeFetch(url, init)))
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('is told in the end that it didn’t work, also when the homeserver refuses that at first', async () => {
    const id = await ready()
    world.githubError = 502
    const {id: tick} = await world.react(OWNER, id)
    pass(6)
    world.refusesMessages = 2
    expect(await world.push(tick)).toBe(502)
    expect(await world.push(tick)).toBe(200)
    expect(world.last().body).toContain('Sorry, I couldn’t handle your last ✅')
  })

  it('that can’t be dealt with yet is told so at once, and once, and works when it’s pushed again', async () => {
    const id = await ready()
    world.githubError = 502
    const {id: tick, status} = await world.react(OWNER, id)
    await world.push(tick)
    expect(status).toBe(502)
    expect(world.bodies().filter(body => body.includes('keep trying'))).toHaveLength(1)
    world.githubError = null
    await world.push(tick)
    expect(world.merges).toHaveLength(1)
  })
})

describe('an approval of something that can’t be approved', () => {
  it('of the message that a pull request is there is told to wait for the result', async () => {
    world.files = [{filename: 'scripts/upload.mjs', additions: 1, deletions: 0}] // or it would ask already
    await world.openPull()
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({status: 200, said: [expect.stringContaining('when it’s ready')]})
  })

  it('of any other message in the thread is shown the right one', async () => {
    const first = world.sent[0].id
    await ready()
    expect(await answerTo(ADMIN, first)).toMatchObject({said: [expect.stringContaining('latest message in this thread that asks for a ✅')]})
    expect(world.merges).toEqual([])
  })

  it('of a result that was replaced in the room is given a link to the new one', async () => {
    const old = await ready({number: 20, ...elsewhere})
    world.pull!.head.sha = 'bbb'
    await world.finishChecks('success')
    const {id: latest} = world.last()
    expect(await answerTo(OWNER, old)).toMatchObject({said: [expect.stringContaining(`https://matrix.to/#/!room:x/${latest}`)]})
  })

  it('of one that failed since is told about that one, not about another that its title names', async () => {
    const id = await ready({number: 20, ...elsewhere})
    Object.assign(world.pull!, {title: 'Undo https://github.com/Stvad/achat/pull/3', head: {...world.pull!.head, sha: 'bbb'}})
    await world.finishChecks('failure')
    expect(world.shown(id)).toContain('/pull/3')
    const {said} = await answerTo(OWNER, id)
    expect(said).toEqual([expect.stringContaining('Its result isn’t there yet')])
  })

  it('of something Claude said in the thread under a result in the room is given that link, too', async () => {
    const id = await ready({number: 20, ...elsewhere})
    const {said: [thanks]} = await answerTo(FRIEND, id)
    expect(thanks).toContain('Yours can’t merge it')
    expect(await answerTo(ADMIN, world.last().id)).toMatchObject({said: [expect.stringContaining(`https://matrix.to/#/!room:x/${id}`)]})
  })

  it('of one that only the owner’s computer can merge is told that', async () => {
    world.files = [{filename: 'scripts/upload.mjs', additions: 1, deletions: 0}]
    expect(await answerTo(OWNER, await ready())).toMatchObject({said: [expect.stringContaining('owner’s computer')]})
  })

  it('of one that changes the checks counts only if it’s the owner’s, and the message says so', async () => {
    world.files = [{filename: 'scripts/check.mjs', additions: 1, deletions: 0}]
    const id = await ready()
    expect(world.shown(id)).toMatch(/waits for the owner to put a ✅.*it changes the checks themselves/)
    expect(world.last().content['m.mentions']).toEqual({user_ids: [OWNER]})
    expect(await answerTo(ADMIN, id)).toMatchObject({said: [expect.stringContaining('Only the owner’s')]})
    expect(world.merges).toEqual([])
    await world.react(OWNER, id)
    expect(world.merges).toHaveLength(1)
  })

  it('isn’t enough for a friend’s request that only the computer can merge, which the owner hears of', async () => {
    world.invited.set(FRIEND, OWNER)
    world.files = [{filename: 'scripts/upload.mjs', additions: 1, deletions: 0}]
    await world.write(FRIEND, '@Claude upload faster')
    await world.openPull({number: 30})
    await world.finishChecks('success')
    expect(world.last()).toMatchObject({body: expect.stringContaining('owner’s computer'), content: {'m.mentions': {user_ids: [FRIEND, OWNER]}}})
  })

  it('of one that’s merged already is told that, but not when it was this ✅ that merged it', async () => {
    const id = await ready()
    const {id: tick} = await world.react(OWNER, id)
    const said = world.sent.length
    pass(1)
    await world.push(tick)
    expect(world.sent).toHaveLength(said)
    expect(await answerTo(ADMIN, id)).toMatchObject({said: [expect.stringContaining('merged already')]})
  })

  it('of one that’s closed is told that', async () => {
    const id = await ready()
    world.pull!.state = 'closed'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(await answerTo(OWNER, id)).toMatchObject({said: [expect.stringContaining('closed')]})
  })

  it('where there’s no pull request at all is told that', async () => {
    expect(await answerTo(OWNER, world.last().id)).toMatchObject({said: [expect.stringContaining('nothing to merge here yet')]})
  })

  it('by somebody who may not approve, or on somebody else’s message, stays between people', async () => {
    const id = world.put(FRIEND, {msgtype: 'm.text', body: 'nice'})
    expect(await answerTo(FRIEND, world.last().id)).toMatchObject({said: []})
    expect(await answerTo(OWNER, id)).toMatchObject({said: []})
  })
})

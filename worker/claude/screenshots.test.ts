// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, MERGED, OWNER, PNG, type World} from './world.testing'

// What a request's change looks like shows in its thread while it's still being worked on.

const DAY = 24 * 60 * 60 * 1000
const drawn = (...what: number[]) => Uint8Array.from([...PNG, ...what])
let world: World
let thread: string
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)
const show = () => world.session({state: 'busy', seen: 9, show: true})
/** What was posted since. */
const since = async (act: () => Promise<unknown>) => {
  const before = world.sent.length
  await act()
  return world.sent.slice(before)
}
const enter = async (asker = OWNER) => {
  world = createWorld()
  world.invited.set(FRIEND, OWNER)
  vi.stubGlobal('fetch', world.fakeFetch)
  thread = (await world.write(asker, '@Claude show the weekday')).id
  world.screenshots = {'1-before.png': drawn(1), '2-after.png': drawn(2)}
}
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await enter()
  return () => vi.useRealTimers()
})

describe('pictures of a change that isn’t done', () => {
  it('come at once when its session says so, and that nothing can be approved yet', async () => {
    let answer: unknown
    const posted = await since(async () => { answer = await show() })
    expect(answer).toEqual({follow_ups: [], stop: false, shown: 2})
    expect(posted.map(({body}) => body)).toEqual(['1-before.png', '2-after.png', expect.stringMatching(/so far.*still being worked on and reviewed.*nothing to approve yet/)])
    for (const {content} of posted) expect(content['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: thread})
    expect(posted.map(({content}) => content['m.mentions'])).toEqual([{}, {}, {user_ids: [OWNER]}])
  })

  it('tell whoever wrote something about them, too', async () => {
    await enter(FRIEND)
    await world.write(OWNER, 'a bit less', {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
    await show()
    expect(world.last().content['m.mentions']).toEqual({user_ids: [FRIEND, OWNER]})
  })

  it('come again only if they have changed, also days later and when one goes back to what it was', async () => {
    await show()
    pass(2 * DAY)
    expect(await since(show)).toEqual([])
    const after = async (file: Uint8Array<ArrayBuffer>) => {
      world.screenshots['2-after.png'] = file
      return (await since(show)).map(({body}) => body)
    }
    for (const file of [drawn(3), drawn(2), drawn(3)]) expect(await after(file)).toEqual(['2-after.png', expect.stringContaining('so far')])
  })

  it('come once when two calls are at it, and completely after a failure', async () => {
    expect(await since(() => Promise.all([show(), show()]))).toHaveLength(3)
    await enter()
    for (const refused of ['1-before.png', '2-after.png', 'so far']) {
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes(refused) ? Promise.resolve(new Response('{}', {status: 429})) : world.fakeFetch(url, init)))
      expect(await show()).toBe(502)
    }
    vi.stubGlobal('fetch', world.fakeFetch)
    await show()
    expect(world.sent.slice(1).map(({body}) => body)).toEqual(['1-before.png', '2-after.png', expect.stringContaining('so far')])
    expect(await since(show)).toEqual([])
  })

  it('are at most four, small ones, and nothing that only has the name of a picture', async () => {
    world.screenshots = {
      ...Object.fromEntries([1, 2, 3].map(n => [`${n}.png`, drawn(n)])), '4.png': new TextEncoder().encode('<script>alert(1)</script>....'), '5.png': drawn(5),
      'a.svg': drawn(6), 'a b.png': drawn(7), 'big.png': new Uint8Array(3_000_001),
    }
    expect((await since(show)).map(({body}) => body)).toEqual(['1.png', '2.png', '3.png', expect.stringContaining('so far')])
    world.screenshots = {'4.png': new TextEncoder().encode('no picture, still. And long enough')}
    expect(await since(show)).toEqual([])
  })

  it.each([['it’s a draft again', {draft: true}], ['it’s merged, for what comes next', MERGED]])('aren’t posted as such while somebody can approve it, but are once %s', async (_, over) => {
    await world.openPull()
    world.screenshots['2-after.png'] = drawn(3)
    expect([await since(show), await show()]).toEqual([[], {follow_ups: [], stop: false, shown: 0}])
    Object.assign(world.pull!, over)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(await since(show)).toHaveLength(2)
  })

  it('aren’t posted for a session that was told to stop', async () => {
    await world.write(OWNER, 'stop', {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
    expect(await since(show)).toEqual([])
  })

  it('aren’t looked for unless it says so', async () => {
    for (const report of [{}, {show: 'yes'}, {doing: 'Drawing'}]) await world.session({state: 'busy', ...report})
    expect(world.requested.filter(request => request.includes('contents'))).toEqual([])
  })

  it('say nothing about the pull request: a finding that its session looks into stays with it', async () => {
    await show()
    expect(world.rows('SELECT said_at FROM claude_runs')).toEqual([{said_at: null}])
    expect(world.rows('SELECT * FROM claude_said')).toEqual([])
  })
})

it('a result comes with only those pictures that weren’t there as they are now', async () => {
  await show()
  world.screenshots['2-after.png'] = drawn(3)
  world.checks = 'success'
  const posted = await since(() => world.openPull())
  expect(posted.map(({body}) => body)).toEqual(['2-after.png', expect.stringContaining('needs the owner’s approval')])
})

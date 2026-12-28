// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {inThread} from './desk'
import {createWorld, FRIEND, MERGED, OWNER, PNG, type World} from './world.testing'

// What a request's change looks like shows in its thread while it's still being worked on.

const DAY = 24 * 60 * 60 * 1000
const drawn = (...what: number[]) => Uint8Array.from([...PNG, ...what])
let world: World
let thread: string
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)
/** After a while, because a session can't have us look all the time. */
const show = () => {
  pass(5000)
  return world.session({state: 'busy', seen: 9, show: true})
}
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
    expect(posted.map(({body}) => body)).toEqual([expect.stringMatching(/so far.*still being worked on and reviewed.*nothing to approve yet/), '1-before.png', '2-after.png'])
    for (const {content} of posted) expect(content['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: thread})
    expect(posted.map(({content}) => content['m.mentions'])).toEqual([{user_ids: [OWNER]}, {}, {}])
  })

  it('tell whoever wrote something about them, too', async () => {
    await enter(FRIEND)
    await world.write(OWNER, 'a bit less', inThread(thread))
    const [words] = await since(show)
    expect(words.content['m.mentions']).toEqual({user_ids: [FRIEND, OWNER]})
  })

  it('come again only if they have changed, also days later and when one goes back to what it was', async () => {
    await show()
    pass(2 * DAY)
    expect(await since(show)).toEqual([])
    const after = async (file: Uint8Array<ArrayBuffer>) => {
      world.screenshots['2-after.png'] = file
      return (await since(show)).map(({body}) => body)
    }
    for (const file of [drawn(3), drawn(2), drawn(3)]) expect(await after(file)).toEqual([expect.stringContaining('so far'), '2-after.png'])
  })

  it('come once when two calls are at it, and the rest after a failure, under the same words again', async () => {
    expect(await since(() => Promise.all([1, 2].map(() => world.session({state: 'busy', show: true}))))).toHaveLength(3)
    expect(await since(show)).toEqual([])
    await enter()
    for (const refused of ['so far', '1-before.png', '2-after.png']) {
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (String(init?.body).includes(refused) ? Promise.resolve(new Response('{}', {status: 429})) : world.fakeFetch(url, init)))
      expect(await show()).toBe(502)
      pass(1000)
    }
    vi.stubGlobal('fetch', world.fakeFetch)
    await show()
    const words = expect.stringContaining('so far')
    expect(world.sent.slice(1).map(({body}) => body)).toEqual([words, words, '1-before.png', words, '2-after.png'])
    expect(await since(show)).toEqual([])
  })

  describe('end with the one that’s true, when an older call', () => {
    const drawAfter = (what: number) => { world.screenshots = {'after.png': drawn(...Array<number>(what).fill(7))} }
    const sizes = () => world.sent.flatMap(({content}) => (content.msgtype === 'm.image' ? [(content.info as {size: number}).size - PNG.length] : []))
    /** Shows the second one, but lets it go on only after `meanwhile`: first with what `isHeld`, before that's heard, and then the newer
     *  ones, each after it was heard if they are held too. */
    const slowly = async (isHeld: (url: string, body: string) => boolean, newer: number[], {holdsNewer = false} = {}) => {
      drawAfter(1)
      await show()
      const held: (() => void)[] = []
      const wait = () => new Promise<void>(resolve => { held.push(resolve) })
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const isMine = isHeld(url, String(init?.body))
        if (isMine && !held.length) await wait()
        else if (isMine && holdsNewer) {
          const response = await world.fakeFetch(url, init)
          await wait()
          return response
        }
        return world.fakeFetch(url, init)
      })
      drawAfter(2)
      const calls = [show()]
      await vi.waitFor(() => expect(held).toHaveLength(1))
      for (const what of newer) {
        drawAfter(what)
        const call = show()
        if (holdsNewer) await vi.waitFor(() => expect(held).toHaveLength(2))
        else await call
        calls.push(call)
      }
      for (const [i, goOn] of held.entries()) {
        goOn()
        await calls[i]
      }
      vi.stubGlobal('fetch', world.fakeFetch)
      await show()
      expect(sizes().at(-1)).toBe(newer.at(-1))
      expect(await since(show)).toEqual([])
    }
    const isPosting = (_: string, body: string) => body.includes('m.image')

    it('posts its own last', () => slowly(isPosting, [3]))
    it('posts its own last, and the newer one is noted last', () => slowly(isPosting, [3], {holdsNewer: true}))
    it('begins to post only after two newer ones', () => slowly(url => url.endsWith('/upload'), [3, 1]))
  })

  it.each([1, 2, 3])('end with the one that’s true, also if the answers to %s before it got lost', async lost => {
    const after = async (what: number) => {
      world.screenshots = {'after.png': drawn(...Array<number>(what).fill(7))}
      await show()
      return (world.sent.findLast(({content}) => content.msgtype === 'm.image')!.content.info as {size: number}).size - PNG.length
    }
    expect(await after(1)).toBe(1)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      return String(init?.body).includes('m.image') ? Promise.reject(new TypeError('Failed to fetch')) : response
    })
    for (let i = 0; i < lost; i++) expect(await after(2 - i % 2)).toBe(2 - i % 2)
    vi.stubGlobal('fetch', world.fakeFetch)
    // The same one again isn't posted twice.
    expect((await since(show)).filter(({content}) => content.msgtype === 'm.image')).toEqual([])
    expect(await after(1 + lost % 2)).toBe(1 + lost % 2)
    expect(await since(show)).toEqual([])
  })

  it('never come without those words: nothing is posted if one can’t be had, whatever they’re called', async () => {
    world.oddEntries = [{name: '3.png', type: 'file', size: 9, sha: 'gone'}]
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.endsWith('/git/blobs/gone') ? Promise.resolve(new Response('{}', {status: 404})) : world.fakeFetch(url, init)))
    const before = world.sent.length
    for (let i = 0; i < 2; i++) expect(await show()).toBe(502)
    expect(world.sent).toHaveLength(before)
    world.oddEntries = []
    for (const name of ['so-far-1.png', 'picture-1.png', '1.png']) {
      world.screenshots = {[name]: drawn(1)}
      expect((await since(show)).map(({body}) => body)).toEqual([expect.stringContaining('so far'), name])
    }
  })

  it('end at some point, and then come only with the result', async () => {
    for (let i = 0; i < 24; i++) {
      world.screenshots = {'after.png': drawn(i)}
      expect(await since(show)).toHaveLength(2)
    }
    world.screenshots = {'after.png': drawn(99)}
    expect(await since(show)).toEqual([])
    world.checks = 'success'
    expect((await since(() => world.openPull())).map(({body}) => body)).toContain('after.png')
  })

  it('are at most four, small ones, and nothing that only has the name of a picture', async () => {
    world.screenshots = {
      ...Object.fromEntries([1, 2, 3].map(n => [`${n}.png`, drawn(n)])), '4.png': new TextEncoder().encode('<script>alert(1)</script>....'), '5.png': drawn(5),
      'a.svg': drawn(6), 'a b.png': drawn(7), 'big.png': new Uint8Array(3_000_001),
    }
    // Listed as GitHub does it: a submodule that names something large in place of a commit.
    world.oddEntries = [{name: '0.png', type: 'file', size: 0, sha: 'large'}, {name: '00.png', type: 'dir', size: 0, sha: 'x'}]
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.endsWith('/git/blobs/large') ? Promise.resolve(new Response(drawn(8))) : world.fakeFetch(url, init)))
    expect((await since(show)).map(({body}) => body)).toEqual([expect.stringContaining('so far'), '1.png', '2.png', '3.png'])
    world.oddEntries = []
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

  it('aren’t posted if it can be approved by the time they’re there', async () => {
    let hasCome = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/upload') && !hasCome) {
        hasCome = true
        await world.openPull()
      }
      return world.fakeFetch(url, init)
    })
    expect((await since(show)).map(({body}) => body).join()).not.toContain('nothing to approve yet')
    expect(hasCome).toBe(true)
  })

  it('aren’t posted if somebody says “stop” while they’re on their way', async () => {
    let hasCome = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/upload') && !hasCome) {
        hasCome = true
        await world.write(OWNER, 'stop', inThread(thread))
      }
      return world.fakeFetch(url, init)
    })
    expect((await since(show)).map(({body}) => body)).toEqual([expect.stringContaining('I’ll stop')])
  })

  it('aren’t posted for a session that was told to stop', async () => {
    await world.write(OWNER, 'stop', inThread(thread))
    expect(await since(show)).toEqual([])
  })

  it('are looked for once in a few seconds, and what isn’t one is read once', async () => {
    world.screenshots = {'1.png': new TextEncoder().encode('no picture, but long enough for one')}
    const asked: string[] = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => { asked.push(url); return world.fakeFetch(url, init) })
    const count = (what: string) => asked.filter(url => url.includes(what)).length
    await show()
    for (let i = 0; i < 9; i++) await world.session({state: 'busy', show: true})
    expect([count('/contents/'), count('/git/blobs/')]).toEqual([1, 1])
    await show()
    expect([count('/contents/'), count('/git/blobs/')]).toEqual([2, 1])
    world.screenshots = {'1.png': drawn(1)}
    expect(await since(show)).toHaveLength(2)
  })

  it('aren’t looked for unless it says so', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => { asked.push(url); return world.fakeFetch(url, init) })
    for (const report of [{}, {show: 'yes'}, {doing: 'Drawing'}]) await world.session({state: 'busy', ...report})
    expect(asked.filter(url => url.includes('/contents/'))).toEqual([])
    await show()
    expect(asked.filter(url => url.includes('/contents/'))).toEqual([expect.stringContaining(encodeURIComponent('refs/heads/claude/ask-'))])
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

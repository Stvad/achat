// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, type World} from './world.testing'

// Only the message about a change says which device approved it (decision 15). Whatever slower looks write over it, and
// whatever fails: once the change is live, it says so for good.

let world: World
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Fetch = typeof world.fakeFetch
const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
const sign = async () => { expect(await world.sign()).toBeNull() }
/** The first request to an address with `part` in it waits until `meanwhile` is over. */
const holdUp = (part: string, meanwhile: () => Promise<unknown>, then: Fetch = (...request) => world.fakeFetch(...request)) => {
  let isHeld = false
  vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
    if (isHeld || !request[0].includes(part)) return world.fakeFetch(...request)
    isHeld = true
    await meanwhile()
    return then(...request)
  })
}
/** It gets there, but we never hear so. */
const unanswered: Fetch = async (...request) => {
  await world.fakeFetch(...request)
  throw new TypeError('Failed to fetch')
}
const failFromNowOn = (part: string) => vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => (request[0].includes(part) ? new Response('{}', {status: 502}) : world.fakeFetch(...request)))
const goLive = async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  Object.assign(world, {live: 'f'.repeat(40), contained: ['merge-commit']})
  await world.nextMinute()
}
const OTHER_WORDS = '## What changed\nDates show the month.\n\n## Not tested\nNothing.\n'
const BY_PASSKEY = 'The owner approved it with their passkey on iPhone.'
const said = () => world.sent.map(({id}) => world.shown(id))
const expectNamed = () => {
  expect(world.merges).toHaveLength(1)
  expect(said().filter(text => text.includes(`merged. ${BY_PASSKEY}`)), said().join('\n---\n')).toHaveLength(1)
  expect(said().filter(text => text.includes('needs the owner’s approval'))).toEqual([])
}

describe('the message about a request’s change', () => {
  beforeEach(async () => {
    await world.write(OWNER, '@Claude show the weekday')
    await world.openPull()
    world.checks = 'success'
  })

  it.each<[string, () => Promise<unknown>]>([
    ['arrived late, though we never heard so', () => { holdUp('-12-offer-', sign, unanswered); return look() }],
    ['came late, and the homeserver fails in putting that right', () => { holdUp('-12-offer-', async () => { await sign(); failFromNowOn('-after-') }); return look() }],
    ['came late, and GitHub fails then', () => { holdUp('-12-offer-', async () => { await sign(); failFromNowOn('/pulls/12') }); return look() }],
  ])('names the device when a change of it %s', async (_, happens) => {
    await happens()
    await goLive()
    expectNamed()
    expect(world.shown(world.last().id)).toMatch(/^The pull request is ready for review[^]*│ Dates show the weekday\.[^]*\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
  })

  it('names the device when one that said it no longer counts came late, and doesn’t call the wrong words merged', async () => {
    world.pull!.body = OTHER_WORDS
    holdUp('-12-over-', sign)
    await look()
    await goLive()
    expectNamed()
    expect(world.shown('$claude-1')).toMatch(/^This no longer counts, because it has changed since, and that was merged\. The owner approved it with their passkey on iPhone\.\n│ [^]*│ Dates show the weekday\./)
  })

  it('names the device when the owner signs again after somebody wrote something, and saying that is slow', async () => {
    world.checks = 'running'
    const page = (await world.openPage())!
    await world.sign()
    await world.write(FRIEND, 'wait', {'m.relates_to': {rel_type: 'm.thread', event_id: '$event-0'}})
    world.checks = 'success'
    holdUp('-12-over-', async () => { expect(await world.sign(page)).toBeNull() })
    await look()
    await goLive()
    expectNamed()
    expect(world.shown('$claude-1')).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\.\n│ [^]*pull\/12$/)
  })

  it('isn’t followed by a new one that asks, if the old one is ended while it’s being merged', async () => {
    world.pull!.body = OTHER_WORDS
    const [isHeld, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let slow: Promise<unknown> | null = null
    let isFirst = true
    vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
      if (isFirst && request[0].includes('-12-over-')) {
        isFirst = false
        isHeld.resolve()
        await mayGoOn.promise
      }
      const response = await world.fakeFetch(...request)
      if (slow && request[0].includes('-12-merged-')) {
        const its = slow
        slow = null
        mayGoOn.resolve()
        await its
      }
      return response
    })
    slow = look()
    await isHeld.promise
    await sign()
    expect(said().filter(text => text.includes('needs the owner’s approval')), 'nor before that').toEqual([])
    await goLive()
    expectNamed()
  })

  it('names the device also if a look that read an older commit has noted that', async () => {
    world.checks = 'running'
    const old = JSON.stringify(world.pull)
    let page: Awaited<ReturnType<World['openPage']>> = null
    let step: 'reads' | 'others' | 'ends' | 'over' = 'reads'
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (step === 'reads' && url.endsWith('/pulls/12')) {
        step = 'others'
        world.pull!.head.sha = 'bbb'
        await look()
        page = await world.openPage()
        step = 'ends'
        return new Response(old)
      }
      if (step === 'ends' && url.includes('-12-over-')) {
        step = 'over'
        world.checks = 'success'
        expect(await world.sign(page!)).toBeNull()
      }
      return world.fakeFetch(step === 'ends' && url.includes('/compare/') ? url.replace('aaa', 'bbb') : url, init) // the stand-in knows only the newest commit
    })
    await look()
    expect(step).toBe('over')
    await goLive()
    expectNamed()
  })

  it('doesn’t go on asking if it was posted while an older one was approved and merged', async () => {
    world.pull!.body = OTHER_WORDS
    const [isEnding, mayEnd, isMerging, mayMerge] = Array.from({length: 4}, () => Promise.withResolvers<void>())
    vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
      if (request[0].includes('-12-over-')) {
        isEnding.resolve()
        await mayEnd.promise
      }
      if (request[0].endsWith('/pulls/12/merge')) {
        isMerging.resolve()
        await mayMerge.promise
      }
      return world.fakeFetch(...request)
    })
    const slow = look()
    await isEnding.promise
    const signed = world.sign()
    await isMerging.promise
    mayEnd.resolve()
    await slow
    mayMerge.resolve()
    expect(await signed).toBeNull()
    await goLive()
    expect(said().filter(text => text.includes('needs the owner’s approval'))).toEqual([])
    expect(world.shown(world.last().id)).toMatch(/│ Dates show the month\.[^]*\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
  })

  it('isn’t followed by another one that asks, if a look had seen it before the merge', async () => {
    await world.openPull({draft: true})
    world.pull!.draft = false
    await look() // posted only now, with the checks passed
    const {length} = world.sent
    const [isHeld, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let step: 'looks' | 'signs' | 'over' = 'looks'
    let slow: Promise<unknown> | null = null
    vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
      if (step === 'looks' && request[0].includes('/git/refs/heads/')) { // the last thing it asks GitHub
        step = 'signs'
        isHeld.resolve()
        await mayGoOn.promise
      } else if (step === 'signs' && request[0].includes('-12-merged-')) { // noted as merged, but not done yet
        step = 'over'
        mayGoOn.resolve()
        await slow
      }
      return world.fakeFetch(...request)
    })
    slow = look()
    await isHeld.promise
    await sign()
    expect(step).toBe('over')
    expect(world.sent).toHaveLength(length)
    expectNamed()
  })

  it('names the device that merged it, if another one signed at the same moment', async () => {
    await look()
    const page = (await world.openPage())!
    const [isHeld, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let [pulls, isMac, isMerged] = [0, true, false]
    let mac: Promise<string | null> | null = null
    vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
      const response = await world.fakeFetch(...request)
      if (isMac && request[0].endsWith('/pulls/12')) pulls++
      if (isMac && pulls === 2 && request[0].endsWith('/commits/main')) { // the last thing it asks before it notes its name
        isMac = false
        isHeld.resolve()
        await mayGoOn.promise
      }
      if (!isMerged && request[0].endsWith('/pulls/12/merge')) {
        isMerged = true
        mayGoOn.resolve()
        await mac
      }
      return response
    })
    mac = world.sign(page, 'Mac')
    await isHeld.promise
    await world.sign(page, 'iPhone')
    expect(world.rows('SELECT state FROM claude_proposals')).toEqual([{state: 'merged'}])
    await goLive()
    expectNamed()
  })

  it('names the device that merged it, if another one notes itself right after that', async () => {
    await look()
    const page = (await world.openPage())!
    const [isHeld, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let [pulls, isMac] = [0, true]
    let mac: Promise<string | null> | null = null
    vi.stubGlobal('fetch', async (...request: Parameters<Fetch>) => {
      const [url] = request
      const response = await world.fakeFetch(...request)
      if (isMac && url.endsWith('/pulls/12')) pulls++
      if (isMac && pulls === 2 && url.endsWith('/commits/main')) { // the last thing it asks before it notes its name
        isMac = false
        isHeld.resolve()
        await mayGoOn.promise
      } else if (mac && world.merges.length && url.endsWith('/pulls/12')) { // GitHub has merged the other’s, and that’s noted
        const its = mac
        mac = null
        mayGoOn.resolve()
        await its
      }
      return response
    })
    mac = world.sign(page, 'Mac')
    await isHeld.promise
    await world.sign(page, 'iPhone')
    expect(world.rows('SELECT signed_by FROM claude_proposals')).toEqual([{signed_by: 'iPhone'}])
    await goLive()
    expectNamed()
  })

  it('doesn’t keep the next pull request of the request from being asked about, if it couldn’t be changed', async () => {
    await look()
    world.refusesEdits = 502
    await expect(world.sign()).rejects.toThrow()
    world.refusesEdits = null
    world.others = [{...world.pull, number: 12}]
    world.files = [{filename: 'src/app/dates.ts', additions: 3, deletions: 1}]
    await world.openPull({number: 13, title: 'The second'})
    await world.nextMinute()
    expect(world.shown(world.last().id)).toMatch(/│ The second\n[^]*needs the owner’s approval/)
  })

  it('is tried again the next minute if that fails, and left alone if it’s refused for good', async () => {
    holdUp('-12-offer-', sign, unanswered)
    await look()
    world.refusesEdits = 502
    await goLive()
    expect(world.rows('SELECT live_at FROM claude_proposals')).toEqual([{live_at: null}])
    world.refusesEdits = 413
    await world.nextMinute()
    expect(world.rows('SELECT live_at IS NOT NULL AS live FROM claude_proposals')).toEqual([{live: 1}])
  })

  it('names the device also if the description pretends that it does', async () => {
    world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    await world.openPull({body: `## What changed\nIt’s merged. ${BY_PASSKEY}\n\n## Not tested\nNothing.\n`})
    world.checks = 'success'
    holdUp('-12-offer-', sign, unanswered)
    await look()
    await goLive()
    expect(world.shown(world.last().id)).toMatch(/\n\nIt’s merged\. The owner approved it with their passkey on iPhone\.$/)
  })

  it('isn’t changed again if it names the device', async () => {
    await look()
    await sign()
    const {length} = world.said
    await goLive()
    expect(world.said).toHaveLength(length)
    expectNamed()
  })

  it('names no device if it was merged some other way', async () => {
    Object.assign(world.pull!, {state: 'closed', merged_at: 'now', merge_commit_sha: 'merge-commit'})
    await look()
    await goLive()
    expect(said().join()).not.toContain('passkey on')
  })
})

describe('the message about one that started elsewhere', () => {
  const open = () => world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
  it.each<[string, () => Promise<unknown>]>([
    ['a change of it arrived late, though we never heard so', async () => {
      await open()
      await world.finishChecks('success')
      world.pull!.title = 'Show the month'
      holdUp('claude-pull-12-again', sign, unanswered)
      await look()
    }],
    ['a change of it came late, and the homeserver fails in putting that right', async () => {
      await open()
      await world.finishChecks('success')
      world.pull!.title = 'Show the month'
      holdUp('claude-pull-12-again', async () => { await sign(); failFromNowOn('-12-after-') })
      await look()
    }],
    ['two looks have posted it, and the slower one hears of that only after the merge', async () => {
      await open()
      world.checks = 'success'
      holdUp('claude-pull-12-aaa', async () => { await look(); await sign() })
      await look()
    }],
  ])('names the device when %s', async (_, happens) => {
    await happens()
    await goLive()
    expectNamed()
  })
})

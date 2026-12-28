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
    await goLive()
    expectNamed()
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

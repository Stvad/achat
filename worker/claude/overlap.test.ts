// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, OWNER, type World} from './world.testing'

// Two looks at the same pull request at once: GitHub calls more than once when its checks end.

let world: World
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  world = createWorld()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The first request to an address with `part` in it waits until `meanwhile` is over. */
const holdUp = (part: string, meanwhile: () => Promise<unknown>) => {
  let isHeld = false
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!isHeld && url.includes(part)) {
      isHeld = true
      await meanwhile()
    }
    return world.fakeFetch(url, init)
  })
}

it.each([
  ['before it sees what merging would change', '/commits/main'],
  ['after that', '/git/refs/heads/'],
])('says nothing more about an approval when another look merges it %s', async (_, part) => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
  await world.openPull()
  await world.sign()
  const said = world.sent.length
  world.checks = 'success'
  holdUp(part, () => world.webhook('pull_request', {pull_request: {number: 12}}))
  await world.finishChecks('success')
  expect(world.sent).toHaveLength(said)
  expect(world.shown(world.sent[said - 1].id)).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\.$/)
})

it('doesn’t ask about what has just been merged, though nobody asked for it here', async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
  await world.finishChecks('success')
  holdUp('/commits/main', () => world.sign())
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.bodies()).toEqual([expect.stringMatching(/^The pull request is ready/)])
  expect(world.shown(world.sent[0].id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\./)
})

it('goes on saying who approved it when a slower look has changed the message meanwhile', async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
  await world.finishChecks('success')
  world.pull!.title = 'Show the month'
  holdUp('claude-pull-12-again', () => world.sign())
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.merges).toHaveLength(1)
  expect(world.shown(world.sent[0].id)).toMatch(/^It’s merged\. The owner approved it with their passkey on iPhone\./)
})

it('asks only once when the checks pass while it still asks for an early one', async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
  holdUp('/contents/', () => world.finishChecks('success')) // the screenshots, right before it asks
  await world.openPull()
  const asking = world.sent.filter(({id}) => world.shown(id).includes('needs the owner’s approval'))
  expect(asking).toHaveLength(1)
  const [, ...more] = world.sent // after the answer to the request
  expect(more.map(({id}) => world.shown(id))).toEqual([expect.stringMatching(/^The pull request is ready/), expect.stringMatching(/^This doesn’t count, because I’ve posted something else about it/)])
  await world.sign()
  expect(world.merges).toHaveLength(1)
})

it('leaves the early message as it is when two looks post the same one', async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
  holdUp('/contents/', () => world.webhook('pull_request', {pull_request: {number: 12}}))
  await world.openPull()
  await world.sign()
  expect(world.shown(world.last().id)).toContain('The owner approved it')
  await world.finishChecks('success')
  expect(world.merges).toHaveLength(1)
})

describe('a message that a slow look changes at the moment of the merge', () => {
  const BY_PASSKEY = /It’s merged\. The owner approved it with their passkey on iPhone\./
  const look = () => world.webhook('pull_request', {pull_request: {number: 12}})
  beforeEach(async () => {
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.write(OWNER, '@Claude show the weekday')
    await world.openPull()
  })
  const card = () => world.shown(world.sent.find(({body}) => body.startsWith('The pull request is ready'))!.id)

  it('still says who approved it when that says that the checks passed', async () => {
    world.checks = 'success'
    holdUp('-12-offer-', async () => { expect(await world.sign()).toBeNull() })
    await look()
    expect(world.merges).toHaveLength(1)
    expect(card()).toMatch(BY_PASSKEY)
  })

  it('still says who approved it when that says that it’s approved and the checks run', async () => {
    holdUp('-12-offer-', () => world.finishChecks('success'))
    await world.sign()
    expect(world.merges).toHaveLength(1)
    expect(card()).toMatch(BY_PASSKEY)
  })

  it('isn’t said to be what was merged if that has other words by then', async () => {
    const {id} = world.sent.find(({body}) => body.startsWith('The pull request is ready'))!
    world.checks = 'success'
    holdUp('-12-offer-', async () => {
      world.pull!.body = '## What changed\nDates show the month.\n\n## Not tested\nNothing.\n'
      await look()
      expect(await world.sign()).toBeNull()
    })
    await look()
    expect(world.merges).toHaveLength(1)
    expect(world.shown(id)).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\./)
    expect(world.shown(id)).not.toContain('Dates show the weekday')
  })

  it.each([['of a request', true], ['of one that started elsewhere', false]])('still says who approved it when that comes before the merge is noted: %s', async (_, isAsked) => {
    if (!isAsked) {
      world = createWorld()
      vi.stubGlobal('fetch', world.fakeFetch)
      await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
      await world.finishChecks('success')
      world.pull!.title = 'Show the month'
    }
    world.checks = 'success'
    const [isHeld, mayGoOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let slow: Promise<unknown> | null = null
    let isFirst = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (isFirst && url.includes(isAsked ? '-12-offer-' : 'claude-pull-12-again')) {
        isFirst = false
        isHeld.resolve()
        await mayGoOn.promise
      }
      const response = await world.fakeFetch(url, init)
      if (slow && url.includes('-12-merged-')) {
        const its = slow
        slow = null
        mayGoOn.resolve()
        await its
      }
      return response
    })
    slow = look()
    await isHeld.promise
    expect(await world.sign()).toBeNull()
    expect(card()).toMatch(BY_PASSKEY)
  })
})

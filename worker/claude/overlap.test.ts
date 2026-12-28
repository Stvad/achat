// @vitest-environment node
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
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
  expect(world.last().body).not.toContain('when its checks are done')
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

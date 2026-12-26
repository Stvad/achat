// @vitest-environment node
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, OWNER, type World} from './world.testing'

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
  await world.react(ADMIN, world.last().id)
  const said = world.sent.length
  world.checks = 'success'
  holdUp(part, () => world.webhook('pull_request', {pull_request: {number: 12}}))
  await world.finishChecks('success')
  expect(world.bodies().slice(said)).toEqual([expect.stringMatching(/^Merged\. /)])
  expect(world.shown(world.sent[said - 1].id)).toMatch(/It’s merged\.$/)
})

it('doesn’t ask for a ✅ on what has just been merged, though nobody asked for it here', async () => {
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
  await world.finishChecks('success')
  holdUp('/commits/main', () => world.react(ADMIN, world.last().id))
  await world.webhook('pull_request', {pull_request: {number: 12}})
  expect(world.bodies()).toEqual([expect.stringMatching(/^The pull request is ready/), expect.stringMatching(/^Merged\. /)])
  expect(world.shown(world.sent[0].id)).toMatch(/^It’s merged\./)
})

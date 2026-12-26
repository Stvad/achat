// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createOverlap, failing} from './overlapping.testing'
import {createWorld, OWNER, type World} from './world.testing'

// The homeserver, GitHub and Anthropic each fail now and then, at any point of what the Worker does.

const HOUR = 60 * 60 * 1000
const inWorld = async (story: (world: World, run: ReturnType<typeof createOverlap>['run']) => Promise<void>) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld({dailyLimit: 1}) // so that an attempt that came to nothing must not count
  try {
    await story(world, createOverlap(world).run)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}

fuzz('has a session on a pull request that can’t go in within minutes, and says how often truthfully', 25, fc.asyncProperty(fc.constantFrom('failed', 'conflict'), fc.constantFrom(true, false, false), failing, (problem, isThere, given) => inWorld(async (world, run) => {
  await world.write(OWNER, '@Claude show the weekday')
  await world.openPull()
  if (!isThere) await world.session({state: 'leaving'})
  if (problem === 'conflict') Object.assign(world, {checks: 'success', hasConflict: true})
  else world.checks = 'failure'
  const failed = await run([() => world.webhook('pull_request', {pull_request: {number: 12}})], [], given)
  for (let minute = 0; minute < 10; minute++) await world.nextMinute()
  /** How often a session heard of it. */
  const heard = async () => world.briefs.length - 1 + (await world.session() as {follow_ups: object[]}).follow_ups.length
  // Whether that one has started nobody can know, so it isn't tried again for a while.
  if (failed.includes('https://task.x/fire')) return
  expect(await heard(), failed.join('\n')).toBe(1)
  await world.session({state: 'leaving', seen: 9})
  const times = world.briefs.length - 1 + Number(isThere)
  for (let hour = 0; hour < 4; hour++) {
    vi.setSystemTime(Date.now() + HOUR)
    await world.checkUp()
  }
  expect(world.last().body, failed.join('\n')).toContain(times === 1 ? 'looked into once' : `looked into ${times} times`)
})))

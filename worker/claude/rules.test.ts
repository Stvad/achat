// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest'
import {createWorld, OWNER, ROOM, type World} from './world.testing'

// What the rules are is in shared/pushrules.test.ts.
let world: World
const isAboutRules = (request: string) => request.includes('/pushrules/')
const writes = () => world.requested.filter(request => isAboutRules(request) && !request.startsWith('GET '))
const names = () => world.pushRules.override.map(({rule_id: id}) => id).sort()
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})

it('come up to date within the hour, by themselves, and then stay as they are', async () => {
  await world.checkUp()
  expect(names()).toContain('dev.achat.transcript')
  expect(JSON.stringify(world.pushRules.override)).toContain(ROOM)
  expect(writes().length).toBeGreaterThan(0)
  world.requested.length = 0
  await world.checkUp()
  expect(writes()).toEqual([])
})

it('come up to date as soon as a deploy is over', async () => {
  await world.finishDeploy('success')
  expect(names()).toContain('dev.achat.transcript')
})

it('keep nothing else from happening when the homeserver won’t change them', async () => {
  world.starts = [new Promise(() => {})]
  void world.push(world.put(OWNER, {msgtype: 'm.text', body: '@Claude show the weekday'})) // cut off while starting
  await vi.waitFor(() => expect(world.starts).toEqual([]))
  world.refusesRules = true
  vi.useFakeTimers({toFake: ['Date'], now: Date.now() + 60 * 60 * 1000})
  await world.checkUp()
  vi.useRealTimers()
  expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({message: expect.stringContaining('push rules: 403') as string}))
  expect(names()).toEqual([])
  expect(world.last().body).toContain('don’t know')
})

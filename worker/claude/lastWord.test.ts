// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, OWNER, type World} from './world.testing'

// The same thing can be true of a pull request a second time on the same day, and people have to hear of it again.

let world: World
let thread: string
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  thread = (await world.write(OWNER, '@Claude show the weekday')).id
  world.checks = 'success'
  await world.openPull()
  return () => vi.useRealTimers()
})

const look = async (minutes: number) => {
  vi.setSystemTime(Date.now() + minutes * 60_000)
  await world.webhook('pull_request', {pull_request: {number: 12}})
}
const turn = (state: 'open' | 'closed') => {
  world.pull!.state = state
  return look(10)
}
const expectToMerge = async () => {
  expect(world.last().body).toMatch(/^The pull request is ready for review[^]*put a ✅ on this message/)
  await world.react(ADMIN, world.last().id)
  expect(world.merges).toHaveLength(1)
}

it('asks for a ✅ again when a pull request was closed by mistake and opened again', async () => {
  await turn('closed')
  await turn('open')
  await expectToMerge()
})

it('asks for a ✅ again when the checks failed in between and pass after all', async () => {
  await world.finishChecks('failure')
  expect(world.last().body).toContain('having this looked into')
  world.checks = 'success'
  await look(10)
  await expectToMerge()
})

it('says each time that it was closed', async () => {
  for (const state of ['closed', 'open', 'closed'] as const) await turn(state)
  expect(world.last().body).toContain('closed without merging')
})

it.each([
  ['it passed in between', async () => {
    world.checks = 'success'
    await look(10)
  }],
  ['somebody had it tried once more', async () => {
    await world.session()
    await world.write(OWNER, 'try once more', {'m.relates_to': {rel_type: 'm.thread', event_id: thread}})
  }],
])('says again that sessions couldn’t put it right when %s', async (_, inBetween) => {
  const failForGood = async () => {
    world.checks = 'failure'
    await look(10)
    await look(4 * 60)
    return world.sent.filter(({body}) => body.includes('without success')).length
  }
  expect(await failForGood()).toBe(1)
  await inBetween()
  expect(await failForGood()).toBe(2)
})

it('says nothing twice when it’s cut off after it was said', async () => {
  await world.finishChecks('failure')
  world.checks = 'success'
  const {prepare} = world.env.DB
  world.env.DB.prepare = sql => {
    if (/UPDATE claude_proposals SET reported = \?, announced_at/.test(sql)) throw new Error('The database is away')
    return prepare(sql)
  }
  const before = world.sent.length
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await look(10)
  world.env.DB.prepare = prepare
  await look(10)
  expect(world.sent).toHaveLength(before + 1)
  await expectToMerge()
})

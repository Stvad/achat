// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, createWorld, FRIEND, OWNER, type World} from './world.testing'

// Nothing that anyone writes or puts on a message in the room merges what the owner has to approve. The
// room isn't encrypted, so its homeserver could have made all of it.

let world: World
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)
const enter = (options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
}
beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  enter()
  await world.write(OWNER, '@Claude show the weekday')
  await world.session()
  pass(1)
})
afterEach(() => vi.useRealTimers())

const elsewhere = {number: 20, head: {ref: 'claude/share-location', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
const look = () => world.webhook('pull_request', {pull_request: {number: world.pull!.number as number}})
/** Whatever else may look at it again later. */
const everythingElse = async () => {
  await world.finishChecks('success')
  await look()
  for (let count = 0; count < 3; count++) await world.nextMinute()
  await world.checkUp()
}
/** On all that Claude has said, by everybody, and once more when somebody digs them up. */
const tickEverything = async () => {
  const ticks: string[] = []
  for (const {id} of [...world.sent]) for (const who of [OWNER, ADMIN, FRIEND]) ticks.push((await world.react(who, id)).id)
  await everythingElse()
  for (const id of ticks) await world.push(id)
  await everythingElse()
}

it('nothing that’s said makes a link that lets a device in, or lets one in', async () => {
  for (const who of [OWNER, FRIEND]) for (const words of ['@Claude let my new phone merge', '@Claude pnpm merge:device', 'stop', '@Claude /merge/add#code']) await world.write(who, words)
  await world.openPull()
  await tickEverything()
  expect([world.rows('SELECT * FROM merge_invitations'), world.rows('SELECT * FROM merge_passkeys')]).toEqual([[], []])
  expect(world.bodies().join()).not.toMatch(/merge\/add|merge:device/)
})

describe('a ✅ merges nothing', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['on a request’s pull request that has passed', async () => { await world.openPull(); await world.finishChecks('success') }],
    ['while the checks of one still run', () => world.openPull()],
    ['while they run once more after they passed', async () => { await world.openPull(); await world.finishChecks('success'); world.checks = 'running'; await look() }],
    ['on one that nobody here asked for', async () => { await world.openPull(elsewhere); await world.finishChecks('success') }],
    ['on one that changes the checks themselves', async () => { world.files = [{filename: 'scripts/check.mjs', additions: 1, deletions: 0}]; await world.openPull(); await world.finishChecks('success') }],
    ['on one that changes the server part', async () => { world.files = [{filename: 'worker/index.ts', additions: 1, deletions: 0}]; await world.openPull(); await world.finishChecks('success') }],
    ['on one that a friend asked for', async () => {
      world.invited.set(FRIEND, OWNER)
      await world.write(FRIEND, '@Claude make it pink')
      await world.openPull({number: 30})
      await world.finishChecks('success')
    }],
  ])('%s', async (_, prepare) => {
    await prepare()
    await tickEverything()
    expect(world.merges).toEqual([])
    expect(world.titles, 'nor is GitHub asked to').toEqual([])
  })

  describe('where the owner’s plain requests merge by themselves', () => {
    beforeEach(async () => {
      enter({ownerSkipsApproval: true})
      await world.write(OWNER, '@Claude show the weekday')
      pass(1)
    })

    it('on one that GitHub refused', async () => {
      world.mergeStatus = 405
      await world.openPull()
      await world.finishChecks('success')
      expect(world.last().body).toContain('GitHub didn’t let me merge it')
      const asked = world.titles.length
      world.mergeStatus = 200
      await tickEverything()
      expect([world.merges, world.titles.length]).toEqual([[], asked])
    })

    it('on one that waits because of what it changes', async () => {
      world.files = [{filename: 'src/engine/worker.ts', additions: 1, deletions: 0}]
      await world.openPull()
      await world.finishChecks('success')
      await tickEverything()
      expect(world.merges).toEqual([])
    })
  })

  it('that the version before this one had kept', async () => {
    await world.openPull()
    const [{offer_id: offer, reported}] = world.rows('SELECT offer_id, reported FROM claude_proposals') as {offer_id: string; reported: string}[]
    const id = world.put(OWNER, {'m.relates_to': {rel_type: 'm.annotation', event_id: offer, key: '✅'}}, 'm.reaction')
    const about = reported.replace(/-passkey-\w+$/, '')
    await world.env.DB.prepare('INSERT INTO claude_approvals (id, pull, message_id, person, at, about) VALUES (?, 12, ?, ?, ?, ?)').bind(id, offer, OWNER, Date.now(), about).run()
    await world.env.DB.prepare('UPDATE claude_proposals SET reported = ?').bind(`${about}-approved`).run()
    await everythingElse()
    expect(world.merges).toEqual([])
  })
})

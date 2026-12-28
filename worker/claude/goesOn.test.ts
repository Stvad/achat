// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Approved} from '../../merge/door'
import {connectStore} from '../../merge/store'
import {connectProposals} from './proposals'
import {createWorld, FRIEND, MERGED, OWNER, PAGE, type World} from './world.testing'

// An approval whose call was cut off, and what the look of every minute makes of it. Where exactly it was cut off,
// goesOn.fuzz.test.ts tries.

let world: World
const elsewhere = {number: 20, head: {ref: 'claude/share-location', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}}
const ready = async (over: object = {}) => {
  await world.openPull(over)
  await world.finishChecks('success')
}
/** Notes an approval as merge/door.ts does, and then nothing more happened. `after`: what was written last by then. */
const cutOff = async (approved: Approved, {after = [...world.events.keys()].at(-1) as string | undefined, once = 'once', device = 'iPhone'} = {}) => {
  world.rows(`INSERT INTO merge_passkeys (id, key, name, added_at) VALUES ('id-${device}', 'key', '${device}', 0) ON CONFLICT DO NOTHING RETURNING id`)
  const store = connectStore(world.env.DB)
  const row = (await store.use(once, Date.now(), Date.now(), {approved, passkey: `id-${device}`}))!
  if (after) await store.noteAfter(row, after)
}
const read = async () => (await world.openPage())!
const minutes = async (count: number) => { for (let i = 0; i < count; i++) await world.nextMinute() }
const told = () => world.sent.filter(({body}) => body.includes('isn’t merged'))
const inThread = (thread: string) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread}})

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-28')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
})
afterEach(() => vi.useRealTimers())

describe('an approval that was cut off', () => {
  it('merges a minute later, and the chat shows no more than for any other', async () => {
    await ready()
    await cutOff(await read())
    const sent = world.sent.length
    await minutes(3)
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(world.sent).toHaveLength(sent)
    expect(world.shown(world.last().id)).toMatch(/The owner approved it with their passkey on iPhone\.$/)
  })

  it('is kept until its checks have passed, if they still run', async () => {
    await world.openPull()
    await cutOff(await read())
    await minutes(8)
    expect(world.merges).toEqual([])
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
    expect(told()).toEqual([])
  })

  it.each([['it was asked for in the chat', {}, 12], ['it wasn’t', elsewhere, 20]])('says why nothing was merged once, to the owner, in the thread about it, whether or not %s', async (_, over, number) => {
    await ready(over)
    const thread = number === 12 ? '$event-0' : world.last().id
    await cutOff(await read())
    world.pull!.head.sha = 'bbb'
    await minutes(5)
    expect(world.merges).toEqual([])
    expect(told().map(({body, content}) => [body, content['m.mentions'], (content['m.relates_to'] as {event_id: string}).event_id])).toEqual([
      [`You approved this on the page for merging, but it isn’t merged. It has changed since you opened the page, so I didn’t merge it. Please read it again when its checks are done.\n${PAGE}${number}`, {user_ids: [OWNER]}, thread],
    ])
  })

  it('says so in the room if there’s no message about it', async () => {
    await ready(elsewhere)
    await cutOff(await read())
    await world.env.DB.prepare('UPDATE claude_proposals SET message_id = NULL').bind().run()
    world.pull!.state = 'closed'
    await minutes(3)
    expect(told()).toMatchObject([{body: expect.stringContaining('merged or closed already'), content: {'m.mentions': {user_ids: [OWNER]}}}])
    expect(told()[0].content).not.toHaveProperty('m.relates_to')
  })

  it.each([['the owner', OWNER], ['a friend', FRIEND]])('merges nothing if %s has written something in the thread since', async (_, who) => {
    for (const over of [{}, elsewhere]) {
      world.merges.length = 0
      await ready(over)
      const thread = over === elsewhere ? world.last().id : '$event-0'
      await cutOff(await read(), {once: `once-${thread}`})
      await world.write(who, 'Wait', inThread(thread))
      await minutes(3)
      expect(world.merges).toEqual([])
      expect(told().at(-1)!.body).toContain('something was written about it since')
    }
  })

  it('isn’t kept from merging by what’s written elsewhere in the room', async () => {
    await ready()
    await cutOff(await read())
    await world.write(FRIEND, 'Wait for me at the station')
    await minutes(1)
    expect(world.merges).toHaveLength(1)
  })

  it('merges nothing if nobody knows whether something was written', async () => {
    await ready()
    await cutOff(await read(), {after: ''})
    await minutes(3)
    expect(world.merges).toEqual([])
    expect(told()).toMatchObject([{body: expect.stringContaining('can’t tell whether somebody wrote something')}])
  })

  it('had merged it already: it’s shown with the device, and nobody hears that it isn’t merged', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare("UPDATE claude_proposals SET signed_by = 'iPhone', signed_sha = 'aaa'").bind().run()
    Object.assign(world.pull!, MERGED)
    await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run() // which changes nothing about that
    await minutes(3)
    expect(told()).toEqual([])
    expect(world.shown(world.last().id)).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\.$/)
  })

  it('isn’t what was merged if that was another commit', async () => {
    await ready()
    await cutOff(await read())
    Object.assign(world.pull!, MERGED, {head: {...world.pull!.head, sha: 'bbb'}})
    await minutes(3)
    expect(told()).toMatchObject([{body: expect.stringContaining('with another commit than the one you approved')}])
  })

  it('merges nothing once its device was removed, and says so', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run()
    await minutes(3)
    expect(world.merges).toEqual([])
    expect(told()).toMatchObject([{body: expect.stringContaining('was removed')}])
  })

  it('isn’t said to be lost if another one is kept', async () => {
    await world.openPull()
    const page = await read()
    await cutOff(page, {after: ''})
    expect(await world.sign(page)).toBeNull()
    await minutes(3)
    await world.finishChecks('success')
    expect(world.merges).toHaveLength(1)
    expect(told()).toEqual([])
  })

  it('that something was written is still known when GitHub fails at the first later try', async () => {
    await ready()
    await cutOff(await read())
    await world.write(OWNER, 'Wait', inThread('$event-0'))
    world.githubError = 502
    await minutes(1)
    world.githubError = null
    await minutes(3)
    expect(world.merges).toEqual([])
    expect(told()).toMatchObject([{body: expect.stringContaining('something was written about it since')}])
  })

  it('has the minute to itself, because it asks GitHub so much', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare('UPDATE claude_proposals SET look_at = 1').bind().run()
    world.githubError = 502
    await minutes(1)
    expect(world.rows('SELECT look_at FROM claude_proposals')).toEqual([{look_at: 1}])
  })

  it('isn’t kept for the checks any more once it’s over', async () => {
    await world.openPull()
    await cutOff(await read())
    const {offer_id: message} = world.rows('SELECT offer_id FROM claude_proposals')[0] as {offer_id: string}
    const keep = () => connectProposals(world.env.DB).keepSignature({pull: 12, message_id: message, passkey: 'id-iPhone', about: 'x', after_id: '$x'}, 'once', Date.now())
    await world.env.DB.prepare('UPDATE merge_used SET ended_at = 1').bind().run()
    expect([await keep(), world.rows('SELECT * FROM claude_signed')]).toEqual([false, []])
    await world.env.DB.prepare('UPDATE merge_used SET ended_at = NULL').bind().run()
    expect([await keep(), world.rows('SELECT * FROM claude_signed').length]).toEqual([true, 1])
  })
})

it('asks GitHub and the database no more often than Cloudflare allows in one call', async () => {
  for (const over of [{}, elsewhere]) {
    await ready(over)
    await cutOff(await read(), {once: String(world.pull!.number)})
    let requests = 0
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      requests++
      return world.fakeFetch(url, init)
    })
    const before = world.queries()
    await minutes(1)
    expect(world.pull!.merged_at).toBe('now')
    expect(requests).toBeLessThan(50)
    expect(world.queries() - before).toBeLessThan(50)
    vi.stubGlobal('fetch', world.fakeFetch)
  }
})

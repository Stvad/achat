// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Approved} from '../../merge/door'
import {connectStore} from '../../merge/store'
import {askedIn} from './early'
import {openDesk} from './index'
import {connectProposals, type Proposal} from './proposals'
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
  const asked = askedIn((await connectProposals(world.env.DB).byNumber(approved.pull))!)
  if (after && asked) await store.note(row, {after, asked})
}
const read = async () => (await world.openPage())!
const minutes = async (count: number) => { for (let i = 0; i < count; i++) await world.nextMinute() }
const told = () => world.sent.filter(({body}) => body.includes('didn’t go through'))
const inThread = (thread: string) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread}})

beforeEach(async () => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-28')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
  await world.write(OWNER, '@Claude show the weekday')
})
afterEach(() => vi.useRealTimers())

it('knows which message asks for an approval, and that none does once that’s over', () => {
  const asking = {number: 12, run_id: 'run', state: 'open', offer_id: '$offer', result_id: '$result', message_id: null, announced_at: 5, asks: 2, ended_because: null, reported: 'x'} as Proposal
  expect(askedIn(asking)).toBe('$offer 2')
  expect(askedIn({...asking, offer_id: null})).toBe('$result 5')
  expect(askedIn({...asking, run_id: null, message_id: '$message'})).toBe('$message 5')
  for (const over of [{state: 'closed'}, {ended_because: 'it’s a draft again'}, {reported: null}, {reported: 'x-unshown'}, {reported: 'x-unshown-7'}, {offer_id: null, result_id: null}, {run_id: null}] as Partial<Proposal>[]) expect([over, askedIn({...asking, ...over})]).toEqual([over, null])
})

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
      [`You approved this on the page for merging, but that didn’t go through. It has changed since you opened the page, so I didn’t merge it. Please read it again when its checks are done.\n${PAGE}${number}`, {user_ids: [OWNER]}, thread],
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
      expect(told().at(-1)!.body).toContain('Something was written about it before')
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
    expect(told()).toMatchObject([{body: expect.stringContaining('can’t tell whether somebody has objected')}])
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
    expect(told()).toMatchObject([{body: expect.stringContaining('Something was written about it before')}])
  })

  it('has the minute to itself, because it asks GitHub so much', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare('UPDATE claude_proposals SET look_at = 1').bind().run()
    world.githubError = 502
    await minutes(1)
    expect(world.rows('SELECT look_at FROM claude_proposals')).toEqual([{look_at: 1}])
  })

  const about = async () => world.webhook('pull_request', {pull_request: {number: world.pull!.number}})
  it.each([
    ['a draft and ready again', {}, 'running', async () => {
      world.pull!.draft = true
      await about()
      world.pull!.draft = false
      await about()
    }],
    ['a draft and ready again, with nobody having asked for it here', elsewhere, 'success', async () => {
      world.pull!.draft = true
      await about()
      world.pull!.draft = false
      await about()
    }],
    ['closed and opened again', {}, 'success', async () => {
      world.pull!.state = 'closed'
      await about()
      world.pull!.state = 'open'
      await about()
    }],
    ['closed and opened again, and nobody has looked since', {}, 'success', async () => {
      world.pull!.state = 'closed'
      await about()
      world.pull!.state = 'open'
    }],
    ['asked about anew, because the message was deleted', {}, 'running', async () => {
      world.events.get(world.last().id)!.content = {}
      await about()
      await about()
    }],
  ] as const)('isn’t brought back once it was %s, because the chat has taken that back', async (_, over, checks, happens) => {
    await world.openPull(over)
    if (checks === 'success') await world.finishChecks('success')
    await cutOff(await read())
    await happens()
    await minutes(3)
    await world.finishChecks('success')
    expect(world.merges).toEqual([])
    expect(told()).toMatchObject([{body: expect.stringContaining('no longer counted')}])
  })

  it.each([
    ['a draft', elsewhere, {draft: true}, {draft: false}], ['closed', elsewhere, {state: 'closed'}, {state: 'open'}], ['closed, and it was asked for here', {}, {state: 'closed'}, {state: 'open'}],
  ])('isn’t brought back once the chat has said that it’s %s, though we never got to hear that it was said', async (_, over, change, back) => {
    await world.openPull({...over, draft: true})
    Object.assign(world.pull!, {draft: false})
    await world.finishChecks('success') // so that it's asked about only now
    await cutOff(await read())
    let isLost = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      if (!url.includes('/send/m.room.message/')) return response
      isLost = true
      return new Response('{}', {status: 502})
    })
    Object.assign(world.pull!, change)
    await about()
    vi.stubGlobal('fetch', world.fakeFetch)
    Object.assign(world.pull!, back)
    await minutes(3)
    expect([isLost, world.merges]).toEqual([true, []])
    expect(told()).toHaveLength(1)
  })

  it('isn’t brought back by another one of the same thing that the chat has ended', async () => {
    await world.openPull()
    const page = await read()
    await cutOff(page)
    expect(await world.sign(page, 'Mac')).toBeNull()
    await world.write(OWNER, 'Wait', inThread('$event-0'))
    world.checks = 'success'
    await about()
    await minutes(3)
    expect(world.merges).toEqual([])
  })

  it('that came to nothing isn’t told of if it’s merged by then', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare("UPDATE merge_used SET ended_at = ?, words = 'GitHub refused to merge it.'").bind(Date.now()).run()
    Object.assign(world.pull!, MERGED)
    await minutes(3)
    expect(told()).toEqual([])
  })

  it('that came to nothing is told of also if GitHub can’t be asked', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare("UPDATE merge_used SET ended_at = ?, words = 'So I didn’t.'").bind(Date.now()).run()
    world.githubError = 502
    await minutes(2)
    expect(told()).toHaveLength(1)
  })

  it('leaves no note of its device when it comes to nothing', async () => {
    await ready()
    await cutOff(await read())
    await world.env.DB.prepare("UPDATE claude_proposals SET signed_by = 'iPhone', signed_sha = 'aaa'").bind().run()
    await world.write(OWNER, 'Wait', inThread('$event-0'))
    await minutes(3)
    Object.assign(world.pull!, MERGED)
    await about()
    expect(world.sent.map(({id}) => world.shown(id)).filter(text => text.includes('with their passkey on'))).toEqual([])
  })

  it('isn’t kept for the checks any more once it’s over', async () => {
    await world.openPull()
    await cutOff(await read())
    const {offer_id: message} = world.rows('SELECT offer_id FROM claude_proposals')[0] as {offer_id: string}
    const keep = () => connectProposals(world.env.DB).keepSignature({pull: 12, message_id: message, passkey: 'id-iPhone', about: 'x', after_id: '$x'}, 1, 'once', Date.now())
    await world.env.DB.prepare('UPDATE merge_used SET ended_at = 1').bind().run()
    expect([await keep(), world.rows('SELECT * FROM claude_signed')]).toEqual([false, []])
    await world.env.DB.prepare('UPDATE merge_used SET ended_at = NULL').bind().run()
    expect([await keep(), world.rows('SELECT * FROM claude_signed').length]).toEqual([true, 1])
  })
})

it('merges nothing if the device is removed while GitHub takes its time over the last question', async () => {
  await ready()
  const page = await read()
  let asked = 0
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/commits/main') && ++asked === 2) {
      await new Promise(resolve => setImmediate(resolve)) // whatever is asked at the same time is through by then
      await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run()
    }
    return world.fakeFetch(url, init)
  })
  expect(await world.sign(page)).toContain('The device that approved it was removed')
  expect([asked > 1, world.merges]).toEqual([true, []])
})

it('says that the device was removed also if that happens right before it’s kept for the checks', async () => {
  await world.openPull()
  const page = await read()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await world.fakeFetch(url, init)
    if (init?.method === 'DELETE') await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run()
    return response
  })
  expect(await world.sign(page)).toContain('The device that approved it was removed')
})

it('still names the device after a second approval of the same came to nothing, by an outdated answer from GitHub', async () => {
  await ready()
  const [page, before] = [await read(), structuredClone(world.pull)]
  await cutOff(page)
  expect(await world.sign(page)).toBeNull()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.endsWith('/pulls/12') ? new Response(JSON.stringify(before)) : world.fakeFetch(url, init)))
  await minutes(1)
  expect(world.rows("SELECT words IS NOT NULL AS failed FROM merge_used WHERE once = 'once'")).toEqual([{failed: 1}])
  expect(world.rows('SELECT signed_by FROM claude_proposals')).toEqual([{signed_by: 'iPhone'}])
})

it.each([[{reported: 'x'}, null], [{reported: 'x-merged'}, 'iPhone'], [{state: 'merged'}, 'iPhone']])('takes back the note of a device only as long as nothing is noted as merged: %j', async (over, left) => {
  await ready()
  const {proposals} = openDesk(world.env)!
  await proposals.update((await proposals.byNumber(12))!, over as Partial<Proposal>)
  await world.env.DB.prepare("UPDATE claude_proposals SET signed_by = 'iPhone', signed_sha = 'aaa'").bind().run()
  await proposals.unsign(12, 'aaa', 'iPhone')
  expect(await proposals.signerOf(12, 'aaa')).toBe(left)
})

it('says that the device was removed also at a later try, whatever else has changed', async () => {
  await ready()
  await cutOff(await read())
  world.pull!.head.sha = 'bbb'
  await world.env.DB.prepare('DELETE FROM merge_passkeys').bind().run()
  await minutes(3)
  expect(told()).toMatchObject([{body: expect.stringContaining('The device that approved it was removed')}])
})

it('is shown as merged on the page as soon as GitHub has done it, though the chat can’t be told', async () => {
  await ready()
  const page = await read()
  world.homeserverError = 502
  await world.sign(page).catch(() => {})
  expect(world.merges).toHaveLength(1)
  expect(await world.button().show(12)).toMatchObject({view: {state: 'merged', change: {commit: 'aaa'}}, approve: null})
})

it('names the device also if the Worker was stopped right after GitHub had merged it', async () => {
  await ready()
  const page = await read()
  const isMerged = Promise.withResolvers<void>()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await world.fakeFetch(url, init)
    if (!url.endsWith('/merge')) return response
    isMerged.resolve()
    return new Promise<never>(() => {})
  })
  void world.sign(page)
  await isMerged.promise
  vi.stubGlobal('fetch', world.fakeFetch)
  await minutes(3)
  expect(world.merges).toHaveLength(1)
  expect(told()).toEqual([])
  expect(world.shown(world.last().id)).toMatch(/It’s merged\. The owner approved it with their passkey on iPhone\.$/)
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

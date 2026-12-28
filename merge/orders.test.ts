// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest'
import {createTestDatabase} from '../worker/database.testing'
import {fromBase64Url, toBase64Url} from './bytes'
import {createDevice} from './device.testing'
import {knock, workOnLeft, type Door, type Main, type Order} from './door'
import {readNew} from './passkey'
import {HEARING, PATIENCE, TAKEN, TELLING} from './store'

// What becomes of a signature once it's here, whatever happens to the page and to the call that brought it.

const PLACE = {origin: 'https://merge.example', host: 'merge.example'}
const APPROVED = {pull: 7, sha: 'aaa', changes: 'c', words: 'w'}
const MINUTE = 60_000
type Signed = Awaited<ReturnType<typeof createDevice>>

let now: number
let database: ReturnType<typeof createTestDatabase>
let main: {[Key in keyof Main]: ReturnType<typeof vi.fn<Main[Key]>>}
let work: Promise<unknown>[]
let phone: Signed
/** A call that never comes back, as when the Worker is stopped. */
const stopped = () => new Promise<never>(() => {})
const door = (): Door => ({page: `${PLACE.origin}/`, db: database.db, main, now, later: one => void work.push(one)})
const call = async (path: string, body: object) => {
  const {status, body: answer} = await knock(door(), path, new Request(`https://x.example/${path}`, {method: 'POST', body: JSON.stringify(body), headers: {origin: PLACE.origin}}))
  return {status, body: answer as Record<string, unknown> | undefined}
}
const open = async (body: object) => String((await call('open', body)).body!.challenge)
const act = async (device: Signed, challenge: string) => call('act', await device.sign(fromBase64Url(challenge)!))
const join = async (name: string) => {
  const device = await createDevice(PLACE)
  const {passkey} = (await readNew(PLACE, await device.create(new Uint8Array(1))))!
  await database.db.prepare('INSERT INTO merge_passkeys VALUES (?, ?, ?, ?)').bind(device.id, passkey.key, name, now).run()
  return device
}
/** What `by` has to sign to remove the phone. */
const removal = async (by: Signed) => ((await act(by, await open({devices: true}))).body as {devices: {name: string; remove: string}[]}).devices.find(({name}) => name === 'iPhone')!.remove
/** The owner approves it, and the call goes as far as `main.merge` lets it. */
const approve = async () => {
  const challenge = await open({pull: 7})
  expect((await act(phone, challenge)).status).toBe(202)
  return challenge
}
const pass = (ms: number) => { now += ms }
const nextMinute = (after = MINUTE) => {
  pass(after)
  return workOnLeft(door())
}
const how = async (challenge: string, isRead = false) => (await call('how', {challenge, isRead})).body

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  now = Date.parse('2026-12-28')
  database = createTestDatabase()
  work = []
  main = {
    show: vi.fn(async () => ({view: {state: 'open' as const, change: null}, approve: APPROVED})),
    merge: vi.fn(async () => null), tell: vi.fn(async () => {}), refused: vi.fn(async () => {}),
  }
  phone = await join('iPhone')
})

it('is answered at once, and the page can ask how it goes on', async () => {
  const merging = Promise.withResolvers<string | null>()
  main.merge.mockReturnValue(merging.promise)
  const challenge = await approve()
  expect(await how(challenge)).toEqual({isOver: false, problem: null})
  expect((await call('open', {pull: 7})).body).toMatchObject({isGoing: true})
  merging.resolve(null)
  await Promise.all(work)
  expect(await how(challenge)).toEqual({isOver: true, problem: null})
  expect((await call('open', {pull: 7})).body).toMatchObject({isGoing: false})
  expect(await nextMinute()).toBe(false)
  expect(main.merge).toHaveBeenCalledTimes(1)
  expect(main.refused).not.toHaveBeenCalled()
})

it('goes on for as long as the Worker lets it, whether or not anybody waits for the answer', async () => {
  main.merge.mockReturnValue(stopped())
  await approve()
  // Opening, what was asked, and merging.
  expect(work).toHaveLength(3)
})

it('is of the same thing only: another commit isn’t on its way', async () => {
  main.merge.mockReturnValue(stopped())
  await approve()
  for (const other of [{sha: 'bbb'}, {changes: 'd'}, {words: 'x'}, {pull: 8}]) {
    main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, ...other}})
    expect((await call('open', {pull: 7})).body).toMatchObject({isGoing: false})
  }
})

it('is taken up by the look of every minute if the Worker was stopped, but not while the first may still be at it', async () => {
  main.merge.mockReturnValueOnce(stopped())
  await approve()
  expect(await nextMinute(TAKEN - 1)).toBe(false)
  expect(main.merge).toHaveBeenCalledTimes(1)
  expect(await nextMinute(1)).toBe(true)
  expect(main.merge.mock.calls[1]).toEqual([APPROVED, {id: phone.id, name: 'iPhone'}, expect.objectContaining({isLate: true})])
  expect(await nextMinute()).toBe(false)
  expect(main.merge).toHaveBeenCalledTimes(2)
})

it('remembers how the chat was when it was given', async () => {
  main.merge.mockImplementationOnce(async (_, __, order) => {
    await order.note({after: '$last', asked: '$asked'})
    throw new Error('away')
  })
  await approve()
  await Promise.all(work)
  await nextMinute()
  expect(main.merge.mock.calls[1][2]).toMatchObject({isLate: true, noted: {after: '$last', asked: '$asked'}})
})

it('that failed is free for the next look at once', async () => {
  main.merge.mockRejectedValueOnce(new Error('away'))
  await approve()
  await Promise.all(work)
  expect(await nextMinute(1000)).toBe(true)
  expect(main.merge).toHaveBeenCalledTimes(2)
})

it('that came to nothing isn’t told of once the owner has approved the pull request again', async () => {
  main.merge.mockResolvedValueOnce('It has changed.').mockReturnValueOnce(stopped())
  await approve()
  pass(1000)
  main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, sha: 'bbb'}})
  await approve()
  for (let i = 0; i < 5; i++) await nextMinute()
  expect(main.refused).not.toHaveBeenCalled()
})

it('is left to a slow call that has it, however old it is, and only then given up', async () => {
  main.merge.mockRejectedValue(new Error('away'))
  const challenge = await approve()
  await Promise.all(work)
  await nextMinute(PATIENCE - 1000)
  main.merge.mockReturnValueOnce(stopped())
  await database.db.prepare('UPDATE merge_used SET taken_at = ?').bind(now).run()
  await nextMinute(TAKEN - 1)
  expect(await how(challenge)).toMatchObject({isOver: false})
  await nextMinute(1)
  expect(await how(challenge)).toMatchObject({isOver: true})
})

it('isn’t ended by a slow call that failed while the next one is at it', async () => {
  const [first, second] = [Promise.withResolvers<string | null>(), Promise.withResolvers<string | null>()]
  main.merge.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const challenge = await approve()
  const next = nextMinute()
  await vi.waitFor(() => expect(main.merge).toHaveBeenCalledTimes(2))
  first.resolve('It was closed.')
  await Promise.all(work)
  expect(await how(challenge)).toEqual({isOver: false, problem: null})
  second.resolve(null)
  await next
  expect(await how(challenge)).toEqual({isOver: true, problem: null})
})

it('is tried each minute, for five, and then the owner hears of it once', async () => {
  main.merge.mockRejectedValue(new Error('away'))
  const challenge = await approve()
  await Promise.all(work)
  const since = now
  while (now - since < PATIENCE - MINUTE) expect(await nextMinute()).toBe(true)
  expect(main.merge).toHaveBeenCalledTimes(5)
  for (let i = 0; i < 5; i++) expect(await nextMinute()).toBe(false)
  expect(main.merge).toHaveBeenCalledTimes(5)
  expect(await how(challenge)).toMatchObject({isOver: true, problem: expect.stringContaining('didn’t answer for five minutes')})
  expect(main.refused.mock.calls).toEqual([[APPROVED, expect.any(String), expect.stringContaining('didn’t answer for five minutes')]])
})

it('that keeps failing doesn’t keep another one waiting', async () => {
  main.merge.mockImplementation(async (_, by) => by?.name === 'Mac' ? null : Promise.reject(new Error('away')))
  await approve()
  pass(1)
  main.merge.mockReturnValueOnce(stopped())
  await act(await join('Mac'), await open({pull: 7}))
  await nextMinute(TAKEN + 1)
  await nextMinute()
  expect(main.merge.mock.calls.map(([, by]) => by?.name)).toEqual(['iPhone', 'Mac', 'iPhone', 'Mac'])
})

it('that came to nothing is told of in the chat, once, unless the owner has read it on the page', async () => {
  main.merge.mockResolvedValue('It has changed.')
  const closed = await approve()
  pass(1)
  main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, pull: 8}})
  const read = await approve()
  await Promise.all(work)
  expect(await how(read, true)).toMatchObject({problem: 'It has changed.'})
  await how(closed)
  await nextMinute(HEARING / 2)
  expect(main.refused).not.toHaveBeenCalled() // the page may be about to show it
  main.refused.mockRejectedValueOnce(new Error('away'))
  for (let i = 0; i < 4; i++) await nextMinute()
  const [[approved, once, words], ...more] = main.refused.mock.calls
  expect([approved, words]).toEqual([APPROVED, 'It has changed.'])
  expect(more).toEqual([[approved, once, words]]) // the first got lost, and the chat knows it by `once`
})

it('that came to nothing isn’t told of for ever if the chat never takes it, nor does that keep a newer one from being told', async () => {
  main.merge.mockResolvedValue('It has changed.')
  const approveOf = async (pull: number) => {
    main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, pull}})
    await approve()
    pass(1)
  }
  main.refused.mockImplementation(async ({pull}) => pull < 20 ? Promise.reject(new Error('never')) : undefined)
  for (let pull = 10; pull < 16; pull++) await approveOf(pull)
  await approveOf(20)
  await nextMinute()
  expect(main.refused.mock.calls.map(([{pull}]) => pull)).toContain(20)
  await nextMinute(TELLING - 3 * MINUTE)
  main.refused.mockClear()
  await nextMinute()
  expect(main.refused).toHaveBeenCalled()
  await nextMinute()
  main.refused.mockClear()
  await nextMinute()
  expect(main.refused).not.toHaveBeenCalled()
})

it('comes before what’s still to be said, which can wait a minute', async () => {
  main.merge.mockResolvedValueOnce('It has changed.').mockReturnValueOnce(stopped())
  await approve()
  main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, pull: 8}})
  await approve()
  main.refused.mockReturnValue(stopped()) // a homeserver that hangs
  expect(await nextMinute()).toBe(true)
  expect(main.merge).toHaveBeenCalledTimes(3)
  expect(main.refused).not.toHaveBeenCalled()
  void nextMinute()
  await vi.waitFor(() => expect(main.refused).toHaveBeenCalledTimes(1))
})

it('can’t be called read before it’s over', async () => {
  main.merge.mockReturnValueOnce(stopped()).mockResolvedValue('It has changed.')
  await how(await approve(), true)
  await nextMinute()
  await nextMinute()
  expect(main.refused).toHaveBeenCalledTimes(1)
})

it('has nobody who approved it any more once its device was removed', async () => {
  main.merge.mockReturnValueOnce(stopped()).mockResolvedValue('It was removed.')
  await approve()
  const mac = await join('Mac')
  await act(mac, await removal(mac))
  await nextMinute()
  await nextMinute()
  expect(main.merge.mock.calls.map(([, by]) => by?.name ?? null)).toEqual(['iPhone', null])
  expect(main.refused.mock.calls).toEqual([[APPROVED, expect.any(String), 'It was removed.']])
})

it('counts only for whoever has it, until it’s over, and while the device is in', async () => {
  const orders: Order[] = []
  main.merge.mockImplementation(async (_, __, order) => {
    orders.push(order)
    return stopped()
  })
  const counts = () => Promise.all(orders.map(order => order.counts()))
  await approve()
  expect(await counts()).toEqual([true])
  void nextMinute()
  await vi.waitFor(() => expect(orders).toHaveLength(2))
  expect(await counts()).toEqual([false, true])
  await database.db.prepare('DELETE FROM merge_passkeys').bind().run()
  expect(await counts()).toEqual([false, false])
  phone = await join('iPhone')
  await database.db.prepare('UPDATE merge_used SET passkey = ?').bind(phone.id).run()
  expect(await counts()).toEqual([false, true])
  await database.db.prepare('UPDATE merge_used SET ended_at = 1').bind().run()
  expect(await counts()).toEqual([false, false])
})

it.each([[null, 'It was closed.', null], ['It was closed.', null, null], ['It was closed.', 'It has changed.', 'It has changed.']])('ends as %s from a call that was slow, and %s from the next one, say', async (slow, next, problem) => {
  const first = Promise.withResolvers<string | null>()
  main.merge.mockReturnValueOnce(first.promise).mockResolvedValueOnce(next)
  const challenge = await approve()
  await nextMinute()
  first.resolve(slow)
  await Promise.all(work)
  expect(await how(challenge)).toEqual({isOver: true, problem})
})

it('tells the chat once that a device was removed, though two others did it, and no page can call that read', async () => {
  const [mac, pc] = [await join('Mac'), await join('Windows')]
  const removals = await Promise.all([mac, pc].map(async one => [one, await removal(one)] as const))
  for (const [one, remove] of removals) expect((await act(one, remove)).status).toBe(200)
  for (const [, challenge] of removals) expect((await call('how', {challenge, isRead: true})).status).toBe(404)
  await nextMinute()
  expect(main.tell.mock.calls.map(([, words]) => words)).toEqual(['One of your devices can no longer merge: iPhone. Mac removed it.'])
})

it('never gives up telling the chat that a device was removed, nor forgets it, and says it before going on with an approval', async () => {
  const mac = await join('Mac')
  main.tell.mockRejectedValue(new Error('away'))
  await act(mac, await removal(mac))
  await nextMinute()
  expect(main.tell, 'once a minute').toHaveBeenCalledTimes(2)
  await nextMinute(3 * 24 * 60 * MINUTE)
  expect(main.tell).toHaveBeenCalledTimes(3)
  phone = mac
  main.merge.mockRejectedValueOnce(new Error('away'))
  await approve() // which also forgets what's old
  await Promise.all(work)
  main.tell.mockResolvedValue()
  expect(await nextMinute()).toBe(true)
  expect(main.tell).toHaveBeenCalledTimes(4)
  expect(main.tell.mock.invocationCallOrder[3]).toBeLessThan(main.merge.mock.invocationCallOrder[1])
  await nextMinute()
  expect(main.tell).toHaveBeenCalledTimes(4)
  await act(mac, await open({devices: true}))
  pass(2 * 24 * 60 * MINUTE)
  await act(mac, await open({devices: true}))
  expect(database.rows('SELECT once FROM merge_used')).toHaveLength(1)
})

it('tells of several removed devices at once, so that a chat that hangs holds an approval up only once', async () => {
  const [mac, ...others] = [await join('Mac'), await join('Android'), await join('Windows')]
  const {devices} = (await act(mac, await open({devices: true}))).body as {devices: {name: string; remove: string}[]}
  main.tell.mockRejectedValue(new Error('away'))
  for (const {name, remove} of devices) if (name !== 'Mac') await act(mac, remove)
  expect(others).toHaveLength(2)
  main.tell.mockClear()
  const hangs = Promise.withResolvers<void>()
  main.tell.mockReturnValue(hangs.promise)
  const minute = nextMinute()
  await vi.waitFor(() => expect(main.tell).toHaveBeenCalledTimes(3))
  hangs.resolve()
  await minute
})

it('tells the chat of a removed device before anything else', async () => {
  const mac = await join('Mac')
  main.tell.mockRejectedValueOnce(new Error('away'))
  await act(mac, await removal(mac))
  phone = mac
  main.merge.mockResolvedValue('It has changed.')
  main.refused.mockRejectedValue(new Error('never'))
  for (let pull = 10; pull < 16; pull++) {
    pass(1)
    main.show.mockResolvedValue({view: {state: 'open', change: null}, approve: {...APPROVED, pull}})
    await approve()
  }
  await nextMinute()
  expect(main.tell).toHaveBeenCalledTimes(2)
  expect(main.tell.mock.invocationCallOrder[1]).toBeLessThan(main.refused.mock.invocationCallOrder[0])
})

it('says nothing of an approval to whoever can’t show what was signed for it', async () => {
  const challenge = await approve()
  const [bytes, unused] = [fromBase64Url(challenge)!, await open({pull: 7})]
  bytes[0] ^= 1
  for (const wrong of [undefined, null, 7, '', 'x', unused, await open({devices: true}), toBase64Url(bytes)])
    expect([wrong, (await call('how', {challenge: wrong})).status]).toEqual([wrong, 404])
  pass(PATIENCE * 2)
  expect((await call('how', {challenge})).status).toBe(200)
})

it('tells the chat that a device was removed, also if that didn’t answer or the Worker was stopped right then', async () => {
  const mac = await join('Mac')
  for (const fails of [() => Promise.reject(new Error('away')), stopped]) {
    phone = await join('iPhone')
    main.tell.mockClear()
    main.tell.mockImplementationOnce(fails)
    void act(mac, await removal(mac))
    await vi.waitFor(() => expect(main.tell).toHaveBeenCalledTimes(1))
    for (let i = 0; i < 3; i++) await nextMinute()
    expect(main.tell.mock.calls).toEqual(Array(2).fill([expect.any(String), 'One of your devices can no longer merge: iPhone. Mac removed it.']))
    expect(new Set(main.tell.mock.calls.map(([occasion]) => occasion)).size).toBe(1)
  }
  expect(main.refused).not.toHaveBeenCalled()
})

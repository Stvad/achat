// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {createTestDatabase} from '../worker/database.testing'
import {fromBase64Url, sha256, toBase64Url, toBytes} from './bytes'
import {LASTS} from './challenge'
import {createDevice} from './device.testing'
import {hashOf, INVITED, knock, type Main} from './door'

const PAGE = 'https://merge.example/'
const [PLACE, IPHONE] = [{origin: 'https://merge.example', host: 'merge.example'}, 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)']
const APPROVED = {pull: 7, sha: 'aaa', changes: 'c', words: 'w'}
const CHANGE = {commit: 'aaa', since: 0, version: 'aaa-c-w', title: 'Pink', what: 'All is pink', notTested: 'Blue', hasMore: false, files: [], parts: [], review: null, problem: null, isRunning: false, isApproved: false}
type Body = Record<string, unknown>
type Signed = Awaited<ReturnType<typeof createDevice>>

let now: number
let database: ReturnType<typeof createTestDatabase>
let main: {[Key in keyof Main]: ReturnType<typeof vi.fn<Main[Key]>>}
const call = async (path: string, body: unknown, {method = 'POST', origin = PLACE.origin as string | null, agent = IPHONE} = {}) => {
  const request = new Request(`https://somewhere.example/${path}`, {method, ...(method === 'POST' && {body: typeof body === 'string' ? body : JSON.stringify(body)}), headers: {...(origin && {origin}), 'user-agent': agent}})
  const work: Promise<unknown>[] = []
  const {status, body: answer} = await knock({page: PAGE, db: database.db, main, now, later: one => void work.push(one)}, path, request)
  await Promise.all(work)
  return {status, body: answer as Body | undefined}
}
const challengeFor = async (body: Body) => fromBase64Url((await call('open', body)).body!.challenge)!
const sign = async (device: Signed, challenge: unknown, over?: object) => call('act', await device.sign(typeof challenge === 'string' ? fromBase64Url(challenge)! : challenge as Uint8Array<ArrayBuffer>, over))
/** As `pnpm merge:device` does. */
const invite = async (code = 'the-code') => {
  await database.db.prepare('INSERT INTO merge_invitations VALUES (?, ?)').bind(await hashOf(code), now + INVITED).run()
  return code
}
const join = async (agent = IPHONE) => {
  const [device, code] = [await createDevice(PLACE), await invite(`code-${Math.random()}`)]
  expect(await call('add', {code, answer: await device.create(await challengeFor({code}))}, {agent})).toEqual({status: 200, body: {}})
  main.tell.mockClear()
  return device
}
const passkeys = () => database.rows('SELECT id FROM merge_passkeys').map(({id}) => id)

beforeEach(() => {
  now = Date.parse('2026-12-26')
  database = createTestDatabase()
  main = {
    show: vi.fn(async pull => (pull === 7 ? {view: {state: 'open' as const, change: CHANGE}, approve: APPROVED} : pull === 8 ? {view: {state: 'merged' as const, change: null}, approve: null} : null)),
    merge: vi.fn(async () => null), tell: vi.fn(async () => {}), refused: vi.fn(async () => {}),
  }
})

describe('merging', () => {
  it('happens for one of the owner’s passkeys, and exactly as it was shown', async () => {
    const device = await join()
    const {status, body} = await call('open', {pull: 7})
    expect([status, body]).toEqual([200, {state: 'open', change: CHANGE, isGoing: false, challenge: expect.any(String)}])
    expect(await sign(device, body!.challenge)).toEqual({status: 202, body: {}})
    expect(main.merge.mock.calls).toEqual([[APPROVED, {id: device.id, name: 'iPhone'}, expect.objectContaining({isLate: false, noted: null})]])
  })

  it('says why it didn’t', async () => {
    const device = await join()
    main.merge.mockResolvedValue('It has changed.')
    const {challenge} = (await call('open', {pull: 7})).body!
    expect(await call('how', {challenge})).toEqual({status: 404, body: undefined})
    await sign(device, challenge)
    expect(await call('how', {challenge})).toEqual({status: 200, body: {isOver: true, problem: 'It has changed.'}})
  })

  it('has nothing to sign for what isn’t ready, or isn’t there', async () => {
    expect(await call('open', {pull: 8})).toEqual({status: 200, body: {state: 'merged', change: null, isGoing: false, challenge: null}})
    for (const pull of [9, '7', null, 7.5, {}, undefined]) expect((await call('open', {pull})).status).toBe(404)
  })

  it('counts once, for five minutes', async () => {
    const device = await join()
    const challenge = await challengeFor({pull: 7})
    const answer = await device.sign(challenge)
    expect((await call('act', answer)).status).toBe(202)
    expect(await call('act', answer)).toMatchObject({status: 403, body: {problem: expect.stringContaining('no longer counts')}})
    const late = await challengeFor({pull: 7})
    now += LASTS
    expect((await sign(device, late)).status).toBe(403)
    expect((await call('act', answer)).status).toBe(403)
    // One that came in time, and was slow.
    await sign(device, await challengeFor({pull: 7}))
    now -= LASTS
    expect((await call('act', answer)).status).toBe(403)
    expect(main.merge).toHaveBeenCalledTimes(2)
    now += 24 * 60 * 60_000 + 2 * LASTS
    await sign(device, await challengeFor({pull: 7}))
    expect(database.rows('SELECT once FROM merge_used')).toHaveLength(1)
  })

  it('counts once also when it’s sent twice at the same time', async () => {
    const answer = await (await join()).sign(await challengeFor({pull: 7}))
    expect((await Promise.all([1, 2, 3].map(() => call('act', answer)))).map(({status}) => status).sort()).toEqual([202, 403, 403])
    expect(main.merge).toHaveBeenCalledTimes(1)
  })

  it('needs a passkey that’s in, and a signature of its own', async () => {
    const [device, stranger] = [await join(), await createDevice(PLACE)]
    const challenge = await challengeFor({pull: 7})
    const [mine, theirs] = [await device.sign(challenge), await stranger.sign(challenge)]
    for (const answer of [theirs, {...theirs, id: device.id}, {...mine, id: stranger.id}, {...mine, id: undefined}, {...mine, id: {}}, {}, null, []]) expect((await call('act', answer)).status).toBe(403)
    expect(main.merge).not.toHaveBeenCalled()
  })

  it('takes no challenge that we didn’t make, such as one for another change', async () => {
    const device = await join()
    const made = await challengeFor({pull: 7})
    const other = Uint8Array.of(...made.slice(0, 32), ...toBytes(new TextDecoder().decode(made.slice(32)).replace('"pull":7', '"pull":8')))
    expect(other).not.toEqual(made)
    expect((await sign(device, other)).status).toBe(403)
    expect((await sign(device, toBytes('{}'))).status).toBe(403)
    expect(main.merge).not.toHaveBeenCalled()
  })

  it('takes no answer from another page, such as achat’s', async () => {
    const device = await join()
    for (const over of [{origin: 'https://achat.example'}, {host: 'achat.example'}]) expect((await sign(device, await challengeFor({pull: 7}), over)).status).toBe(403)
    expect(main.merge).not.toHaveBeenCalled()
  })
})

describe('devices', () => {
  it('get in with a code from the Mac, which works once, and the owner hears of it before', async () => {
    const [device, code] = [await createDevice(PLACE), await invite()]
    main.tell.mockImplementation(async () => expect(passkeys()).toEqual([]))
    const [first, second] = [await device.create(await challengeFor({code})), await (await createDevice(PLACE)).create(await challengeFor({code}))]
    expect((await call('add', {code, answer: first})).status).toBe(200)
    expect(main.tell.mock.calls).toEqual([[expect.stringMatching(/^added-/), `A new device can merge now: iPhone. If that wasn’t you, remove it here: ${PAGE}devices`]])
    expect((await call('add', {code, answer: second})).status).toBe(403)
    expect(passkeys()).toEqual([device.id])
  })

  it('don’t get in when the invitation is used, or its maker removed, while the owner is told', async () => {
    const [phone, mac] = [await join(), await join('Macintosh')]
    for (const meanwhile of [
      async (_: string, remove: string) => void await sign(mac, remove),
      async (code: string) => void await call('add', {code, answer: await (await createDevice(PLACE)).create(await challengeFor({code}))}),
    ]) {
      const {invite: made} = (await sign(mac, await challengeFor({devices: true}))).body as {invite: string}
      const {devices} = (await sign(mac, await challengeFor({devices: true}))).body as {devices: {name: string; remove: string}[]}
      const [, code] = ((await sign(mac, made)).body as {link: string}).link.split('#')
      const late = await createDevice(PLACE)
      const answer = await late.create(await challengeFor({code}))
      main.tell.mockImplementationOnce(() => meanwhile(code, devices.find(({name}) => name === 'iPhone')?.remove ?? ''))
      expect((await call('add', {code, answer})).status).toBe(403)
      expect(passkeys()).not.toContain(late.id)
    }
    expect(passkeys()).not.toContain(phone.id)
    expect(passkeys()).toHaveLength(2)
  })

  it('don’t get in when the owner can’t be told', async () => {
    const [device, code] = [await createDevice(PLACE), await invite()]
    const answer = await device.create(await challengeFor({code}))
    main.tell.mockRejectedValue(new Error('away'))
    await expect(call('add', {code, answer})).rejects.toThrow('away')
    expect(passkeys()).toEqual([])
  })

  it('don’t get in without a code, with a wrong or old one, or by a signature for something else', async () => {
    const [device, code] = [await createDevice(PLACE), await invite()]
    expect((await call('open', {code: 'wrong'})).status).toBe(403)
    const challenge = await challengeFor({code})
    for (const wrong of ['wrong', '', await hashOf(code)]) expect((await call('add', {code: wrong, answer: await device.create(await challengeFor({code}))})).status).toBe(403)
    expect((await call('add', {code, answer: await device.create(await challengeFor({pull: 7}))})).status).toBe(403)
    expect((await call('add', {code, answer: await device.create(challenge, {origin: 'https://achat.example'})})).status).toBe(400)
    expect((await call('add', {code, answer: null})).status).toBe(400)
    expect((await call('add', {answer: await device.create(challenge)})).status).toBe(400)
    expect(database.rows('SELECT once FROM merge_used')).toEqual([])
    now += INVITED
    expect((await call('open', {code})).status).toBe(403)
    expect((await call('add', {code, answer: await device.create(challenge)})).status).toBe(403)
    expect(passkeys()).toEqual([])
  })

  it('don’t get in with an old code and a new challenge for another', async () => {
    const [device, old] = [await createDevice(PLACE), await invite('old')]
    now += INVITED - 1000
    const challenge = await challengeFor({code: old})
    now += 1000
    expect((await call('add', {code: old, answer: await device.create(challenge)})).status).toBe(403)
    const code = await invite('new')
    expect((await call('add', {code: old, answer: await device.create(await challengeFor({code}))})).status).toBe(403)
    expect(passkeys()).toEqual([])
  })

  it('don’t get in with one code and a challenge for another', async () => {
    const [device, one, other] = [await createDevice(PLACE), await invite('one'), await invite('other')]
    expect((await call('add', {code: one, answer: await device.create(await challengeFor({code: other}))})).status).toBe(403)
    expect(passkeys()).toEqual([])
  })

  it('are shown to one that’s in, which can let in another', async () => {
    const [phone, mac] = [await join(), await join('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')]
    const {body} = await sign(mac, await challengeFor({devices: true}))
    expect(body).toEqual({invite: expect.any(String), devices: [{name: 'iPhone', at: now, isThis: false, remove: expect.any(String)}, {name: 'Mac', at: now, isThis: true, remove: expect.any(String)}]
      .sort((a, b) => (a.name === 'iPhone' ? phone.id : mac.id) < (b.name === 'iPhone' ? phone.id : mac.id) ? -1 : 1)})
    const {body: invited} = await sign(mac, body!.invite)
    const [, code] = /^https:\/\/merge\.example\/add#([\w-]{43})$/.exec(String(invited!.link))!
    const other = await createDevice(PLACE)
    expect((await call('add', {code, answer: await other.create(await challengeFor({code}))}, {agent: 'curl'})).status).toBe(200)
    expect(main.tell.mock.lastCall![1]).toContain('some device')
    expect(passkeys()).toHaveLength(3)
  })

  it('that are removed can do nothing more, and the owner hears of it', async () => {
    const [phone, mac] = [await join(), await join('Macintosh')]
    const waiting = await phone.sign(await challengeFor({pull: 7}))
    const {devices} = (await sign(mac, await challengeFor({devices: true}))).body as {devices: {name: string; remove: string}[]}
    const {status, body} = await sign(mac, devices.find(({name}) => name === 'iPhone')!.remove)
    expect([status, (body!.devices as unknown[]).length]).toEqual([200, 1])
    expect(main.tell.mock.calls).toEqual([[expect.stringMatching(/^removed-/), 'One of your devices can no longer merge: iPhone. Mac removed it.']])
    expect((await call('act', waiting)).status).toBe(403)
    expect(main.merge).not.toHaveBeenCalled()
  })

  it('that are removed can’t come back by a link they made before, or at that moment', async () => {
    const [phone, mac] = [await join(), await join('Macintosh')]
    const {body} = await sign(phone, await challengeFor({devices: true}))
    const {link} = (await sign(phone, body!.invite)).body as {link: string}
    const answer = await phone.sign(await challengeFor({devices: true}).then(async challenge => fromBase64Url(((await sign(phone, challenge)).body as {invite: string}).invite)!))
    const {devices} = (await sign(mac, await challengeFor({devices: true}))).body as {devices: {name: string; remove: string}[]}
    // Removed right after its signature was checked.
    const {prepare} = database.db
    database.db.prepare = sql => {
      if (sql.startsWith('INSERT INTO merge_invitations')) void prepare('DELETE FROM merge_passkeys WHERE id = ?').bind(phone.id).run()
      return prepare(sql)
    }
    const late = (await call('act', answer)).body as {link: string}
    database.db.prepare = prepare
    expect((await call('open', {code: late.link.split('#')[1]})).status).toBe(403)
    expect((await call('open', {code: link.split('#')[1]})).status).toBe(200)
    await sign(mac, devices.find(({name}) => name === 'iPhone')!.remove)
    expect((await call('open', {code: link.split('#')[1]})).status).toBe(403)
  })

  it('can remove themselves, and then see nothing more', async () => {
    const mac = await join()
    const {devices: [{remove}]} = (await sign(mac, await challengeFor({devices: true}))).body as {devices: {remove: string}[]}
    expect((await sign(mac, remove)).body).toEqual({devices: []})
    expect(passkeys()).toEqual([])
  })

  it('can’t sign themselves in again', async () => {
    const [device, code] = [await join(), await invite()]
    expect((await sign(device, await challengeFor({code}))).status).toBe(403)
  })
})

describe('the way in', () => {
  it('is only for our own page', async () => {
    await join()
    for (const options of [{origin: 'https://achat.example'}, {origin: null}, {origin: 'null'}, {method: 'GET'}]) expect(await call('open', {pull: 7}, options)).toEqual({status: 404, body: undefined})
  })

  it('bears anything', async () => {
    expect((await call('open', 'x'.repeat(10_001))).status).toBe(413)
    expect((await call('open', 'not json')).status).toBe(400)
    for (const body of ['null', '5', '[]', '{}', '"x"']) for (const path of ['open', 'act', 'add']) expect((await call(path, body)).status).toBeGreaterThanOrEqual(400)
    expect((await call('else', {})).status).toBe(404)
  })

  it('has a secret of its own in each database, and doesn’t keep a code', async () => {
    const [{secret}] = database.rows('SELECT secret FROM merge_secret')
    expect(secret).toMatch(/^[0-9A-F]{64}$/)
    expect(createTestDatabase().rows('SELECT secret FROM merge_secret')).not.toEqual([{secret}])
    await invite('a code')
    expect(database.rows('SELECT hash FROM merge_invitations')).toEqual([{hash: toBase64Url(await sha256(toBytes('a code')))}])
  })
})

// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {createTestDatabase} from './database.testing'
import {createPhone, decrypt, type Phone} from './decrypt.testing'
import {sendPings} from './deliveryTest'
import worker from './index'
import {createVapidKey, vapidPublicKey} from './webpush'

const APP = 'https://achat.example'
const DAY = 24 * 60 * 60 * 1000
const START = Date.UTC(2026, 11, 26, 17, 23)
const DEVICE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const vapid = await createVapidKey()

let database: ReturnType<typeof createTestDatabase>
let phone: Phone
let now: number
beforeEach(async () => {
  database = createTestDatabase()
  phone = await createPhone()
  now = START
  vi.spyOn(Date, 'now').mockImplementation(() => now)
})

const env = () => ({
  ASSETS: {fetch: async () => new Response('the app')}, DB: database.db, VAPID_PRIVATE_KEY: JSON.stringify(vapid),
})
const post = (path: string, body: unknown, headers: Record<string, string> = {origin: APP}) =>
  worker.fetch(new Request(`${APP}/push/test/${path}`, {method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body)}), env())
const subscription = (name = 'one') => ({endpoint: `https://web.push.apple.com/${name}`, keys: phone.keys})
const turnOn = (over: object = {}) => post('subscribe', {deviceId: DEVICE, label: 'Test phone', subscription: subscription(), ...over})

/** Runs the cron job against a push service giving `status`, and returns what the phones got. */
const cron = async (status = 201) => {
  const pushes: {url: string; ping: {pingId: string; deviceId: string; sentAt: number}}[] = []
  await sendPings(database.db, vapid, () => now, async (url, init) => {
    pushes.push({url: String(url), ping: JSON.parse(await decrypt(init!.body as Uint8Array<ArrayBuffer>, phone))})
    return new Response(null, {status})
  })
  return pushes
}
const losses = () => database.rows('SELECT device_id, at, kind FROM push_test_losses')
const pings = () => database.rows('SELECT sent_at, status, received_at FROM push_test_pings')

describe('requests', () => {
  it('leaves everything outside /push/ to the static files', async () => {
    expect(await (await worker.fetch(new Request(`${APP}/anything`), env())).text()).toBe('the app')
  })

  it('says of a file that isn’t there that it isn’t, and has nobody keep that', async () => {
    // As Cloudflare does: also what isn't there gets the headers for its address (public/_headers).
    const forGood = {'cache-control': 'public, max-age=31536000, immutable'}
    const ask = (status: number) => worker.fetch(new Request(`${APP}/assets/index-1.js`), {...env(), ASSETS: {fetch: async () => new Response(status === 200 ? 'code' : null, {status, headers: forGood})}})
    const [there, missing] = [await ask(200), await ask(404)]
    expect([there.status, there.headers.get('cache-control')]).toEqual([200, forGood['cache-control']])
    expect([missing.status, missing.headers.get('cache-control'), missing.headers.get('content-type')]).toEqual([404, 'no-store', 'text/plain; charset=utf-8'])
  })

  describe('the engine, which is uploaded compressed', () => {
    const forGood = {'cache-control': 'public, max-age=31536000, immutable', 'permissions-policy': 'camera=()', etag: '"1"'}
    const asked: Request[] = []
    /** Only the compressed file is there, as in a release. */
    const files = {fetch: async (...args: Parameters<typeof fetch>) => {
      const request = new Request(...args)
      asked.push(request)
      const {pathname} = new URL(request.url)
      if (pathname !== '/assets/sable_wasm_bg-Ab_-1234.wasm.br') return new Response(null, {status: 404, headers: forGood})
      if (request.headers.get('if-none-match') === '"1"') return new Response(null, {status: 304, headers: forGood})
      return new Response(request.method === 'HEAD' ? null : 'compressed', {headers: {...forGood, 'content-type': 'application/octet-stream'}})
    }}
    const ask = (path: string, init?: RequestInit) => worker.fetch(new Request(`${APP}${path}`, init), {...env(), ASSETS: files})
    const told = ({status, headers}: Response) => [status, ...['content-type', 'content-encoding', 'cache-control', 'permissions-policy', 'etag'].map(name => headers.get(name))]
    const asItself = ['application/wasm', 'br', forGood['cache-control'], 'camera=()', '"1"']
    beforeEach(() => { asked.length = 0 })

    it('comes under its own address and as what it is, for the browser to unpack', async () => {
      const answer = await ask('/assets/sable_wasm_bg-Ab_-1234.wasm?again')
      expect([...told(answer), await answer.text()]).toEqual([200, ...asItself, 'compressed'])
      expect(told(await ask('/assets/sable_wasm_bg-Ab_-1234.wasm', {method: 'HEAD'}))).toEqual([200, ...asItself])
    })

    it('isn’t sent again to a browser that has it', async () => {
      const answer = await ask('/assets/sable_wasm_bg-Ab_-1234.wasm', {headers: {'if-none-match': '"1"'}})
      expect([...told(answer), await answer.text()]).toEqual([304, ...asItself, ''])
    })

    it('isn’t there once a deploy took it away, and nobody keeps that', async () => {
      const answer = await ask('/assets/sable_wasm_bg-gone1234.wasm')
      expect([answer.status, answer.headers.get('cache-control'), answer.headers.get('content-encoding')]).toEqual([404, 'no-store', null])
    })

    it('isn’t what comes when Cloudflare has trouble, so the browser doesn’t try to unpack that', async () => {
      const answer = await worker.fetch(new Request(`${APP}/assets/sable_wasm_bg-Ab_-1234.wasm`), {...env(), ASSETS: {fetch: async () => new Response('trouble', {status: 503, headers: {'content-type': 'text/plain'}})}})
      expect([answer.status, answer.headers.get('content-type'), answer.headers.get('content-encoding'), await answer.text()]).toEqual([503, 'text/plain', null, 'trouble'])
    })

    it('is the only file that’s looked for like that', async () => {
      for (const path of ['/assets/sable_search_worker_bg-Ab_-1234.wasm', '/assets/index-Ab_-1234.js', '/sable_wasm_bg-Ab_-1234.wasm', '/assets/x/sable_wasm_bg-Ab_-1234.wasm', '/x/assets/sable_wasm_bg-Ab_-1234.wasm']) await ask(path)
      expect(asked.filter(({url}) => url.includes('.br'))).toEqual([])
    })
  })

  it.each<[string, Request, object?]>([
    ['nothing there', new Request(`${APP}/none`), {ASSETS: {fetch: async () => new Response(null, {status: 404})}}],
    ['a file without headers', new Request(`${APP}/file`)],
    ['a redirect', new Request(`${APP}/index.html`), {ASSETS: {fetch: async () => Response.redirect(`${APP}/`, 307)}}],
    ['files that can’t be read', new Request(`${APP}/file`), {ASSETS: {fetch: async () => { throw new Error('broken') }}}],
    ['JSON', new Request(`${APP}/push/key`)],
    ['no key for that', new Request(`${APP}/push/key`), {VAPID_PRIVATE_KEY: undefined}],
    ['a call there isn’t', new Request(`${APP}/push/none`)],
    ['another site', new Request(`${APP}/push/test/lost`, {method: 'POST', body: '{}', headers: {origin: 'https://evil.example'}})],
    ['a bad body', new Request(`${APP}/push/test/lost`, {method: 'POST', body: 'x', headers: {origin: APP}})],
    ['nothing to say', new Request(`${APP}/push/test/lost`, {method: 'POST', body: JSON.stringify({deviceId: DEVICE}), headers: {origin: APP}})],
    ['a homeserver', new Request(`${APP}/_matrix/push/v1/notify`, {method: 'POST', body: '{"notification":{"devices":[]}}'})],
    ['Claude’s part', new Request(`${APP}/claude/room`)],
    ['merging while it isn’t set up', new Request(`${APP}/merge/7`)],
  ])('has the same headers on every answer: %s', async (_, request, over = {}) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const {headers} = await worker.fetch(request, {...env(), ...over})
    expect(Object.fromEntries(headers)).toMatchObject({
      'permissions-policy': expect.stringContaining('publickey-credentials-get=(), publickey-credentials-create=()'),
      'content-security-policy': expect.stringMatching(/default-src 'none'.*frame-ancestors 'none'.*sandbox/),
      'cross-origin-opener-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    })
  })

  it('leaves files the headers they have', async () => {
    const own = {'permissions-policy': 'geolocation=(self)', 'content-security-policy': "script-src 'self'", 'cache-control': 'immutable'}
    const {headers} = await worker.fetch(new Request(`${APP}/assets/index-1.js`), {...env(), ASSETS: {fetch: async () => new Response('code', {headers: own})}})
    expect(Object.fromEntries(headers)).toEqual({...own, 'content-type': 'text/plain;charset=UTF-8'})
  })

  it('tells somebody who shares something that achat has to be opened first, when no service worker takes it', async () => {
    const shared = await worker.fetch(new Request(`${APP}/share`, {method: 'POST', body: new FormData()}), {...env(), ASSETS: {fetch: async () => new Response(null, {status: 404})}})
    expect([shared.status, await shared.text()]).toEqual([404, 'Open achat once, and share it again.'])
  })

  it('hands out the public key only', async () => {
    const text = await (await worker.fetch(new Request(`${APP}/push/key`), env())).text()
    expect(JSON.parse(text)).toEqual({publicKey: vapidPublicKey(vapid)})
    expect(text).not.toContain(vapid.d)
  })

  it('refuses other sites, unknown paths, and bodies that are not a small JSON object', async () => {
    const valid = {deviceId: DEVICE, label: 'x', subscription: subscription()}
    expect((await post('subscribe', valid, {origin: 'https://example.com'})).status).toBe(403)
    expect((await post('subscribe', valid, {})).status).toBe(403)
    expect((await post('nothing', {})).status).toBe(404)
    for (const body of ['', 'text', 'null', '7', JSON.stringify({...valid, padding: 'x'.repeat(4096)})])
      expect((await post('subscribe', body)).status).toBe(400)
    expect(database.rows('SELECT * FROM push_test_devices')).toEqual([])
  })

  it('refuses bad device ids, names and addresses', async () => {
    for (const bad of [{deviceId: 'me'}, {deviceId: undefined}, {label: ''}, {label: '   '}, {label: 'x'.repeat(41)}, {label: 'a\u001b[2Jb'}, {label: 5},
      {subscription: null}, {subscription: {...subscription(), endpoint: 'https://example.com/'}}])
      expect((await turnOn(bad)).status, JSON.stringify(bad)).toBe(400)
  })

  it('takes 20 devices and no more, but still lets a known one back in', async () => {
    for (let i = 10; i < 30; i++) expect((await turnOn({deviceId: `${i}111111-1111-4111-8111-111111111111`})).status).toBe(200)
    expect((await turnOn({deviceId: '99111111-1111-4111-8111-111111111111'})).status).toBe(409)
    expect((await turnOn({deviceId: '10111111-1111-4111-8111-111111111111'})).status).toBe(200)
    await post('unsubscribe', {deviceId: '11111111-1111-4111-8111-111111111111'})
    expect((await turnOn({deviceId: OTHER})).status, 'a device that left frees its place').toBe(200)
    expect((await turnOn({deviceId: '11111111-1111-4111-8111-111111111111'})).status, 'and can’t come back past the limit').toBe(409)
  })
})

describe('the test', () => {
  it('sends one ping per device and records when it arrived', async () => {
    await turnOn()
    await turnOn({deviceId: OTHER, subscription: subscription('other')})
    const pushes = await cron()
    expect(pushes.map(push => push.url).sort()).toEqual(['https://web.push.apple.com/one', 'https://web.push.apple.com/other'])
    const {ping} = pushes.find(push => push.ping.deviceId === DEVICE)!
    expect(ping.sentAt).toBe(START)

    // This phone's clock is a day ahead, and it was offline for 30s before it could report.
    now += 90_000
    const report = {pingId: ping.pingId, deviceId: DEVICE, receivedAt: now + DAY - 30_000, reportedAt: now + DAY}
    expect((await post('received', {...report, deviceId: OTHER})).status).toBe(204)
    expect(pings().every(row => row.received_at === null), 'one device can’t report for another').toBe(true)
    expect((await post('received', report)).status).toBe(204)
    now += 50_000
    await post('received', {...report, receivedAt: 1, reportedAt: 1})
    expect(pings()).toContainEqual({sent_at: START, status: 201, received_at: START + 60_000})
    expect((await post('received', {...report, receivedAt: 'soon'})).status).toBe(400)
  })

  it('stops after two weeks, and starting the app does not extend it', async () => {
    const {endsAt} = await (await turnOn()).json()
    expect(endsAt).toBe(START + 14 * DAY)
    now = endsAt - 1
    expect(await (await turnOn()).json()).toEqual({endsAt})
    expect(await cron()).toHaveLength(1)
    now = endsAt
    expect(await cron()).toHaveLength(0)
    expect(await (await turnOn()).json()).toEqual({endsAt: endsAt + 14 * DAY})
  })

  it('sends nothing to a device that was turned off, until it is turned on again', async () => {
    await turnOn()
    expect((await post('unsubscribe', {deviceId: DEVICE})).status).toBe(204)
    expect(await cron()).toHaveLength(0)
    await turnOn({subscription: subscription('two')})
    expect(await cron()).toHaveLength(1)
    expect(losses(), 'turning it off and on is not a loss').toEqual([])
  })
})

describe('losing a subscription', () => {
  it.each([404, 410])('marks it dead when the push service answers %i, keeps the row, and asks for a new one', async status => {
    await turnOn()
    await cron(status)
    expect(losses()).toEqual([{device_id: DEVICE, at: START, kind: 'refused'}])
    expect(pings()).toEqual([{sent_at: START, status, received_at: null}])
    expect(database.rows('SELECT dead_at FROM push_test_devices')).toEqual([{dead_at: START}])
    expect(await cron()).toHaveLength(0)

    expect((await turnOn()).status, 'the same subscription is still dead').toBe(410)
    expect((await turnOn({subscription: subscription('two')})).status).toBe(200)
    expect(await cron()).toHaveLength(1)
    expect(losses(), 'getting a new one is not a second loss').toHaveLength(1)
  })

  it('keeps going after an error that may pass', async () => {
    await turnOn()
    for (const status of [429, 500, 403]) await cron(status)
    expect(pings().map(ping => ping.status)).toEqual([429, 500, 403])
    expect(await cron()).toHaveLength(1)
    expect(losses()).toEqual([])
  })

  it('records a subscription the browser swapped, and keeps one row for the device', async () => {
    await turnOn()
    await turnOn()
    expect(losses()).toEqual([])
    await turnOn({subscription: subscription('two')})
    expect(losses()).toEqual([{device_id: DEVICE, at: START, kind: 'replaced'}])
    expect(database.rows('SELECT endpoint FROM push_test_devices')).toEqual([{endpoint: 'https://web.push.apple.com/two'}])
  })

  it('records once that the app found it missing', async () => {
    await turnOn()
    await post('lost', {deviceId: DEVICE})
    await post('lost', {deviceId: DEVICE})
    expect(await cron()).toHaveLength(0)
    await turnOn({subscription: subscription('two')})
    expect(losses()).toEqual([{device_id: DEVICE, at: START, kind: 'missing'}])
    expect(await cron()).toHaveLength(1)
  })
})

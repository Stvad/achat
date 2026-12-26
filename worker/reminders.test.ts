// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest'
import {createTestDatabase} from './database.testing'
import {createPhone, decrypt} from './decrypt.testing'
import worker from './index'
import {EVERY_MINUTE} from './reminders'
import {createVapidKey} from './webpush'

const APP = 'https://achat.example'
const [ONE, TWO] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const HOUR = 60 * 60 * 1000
const START = Date.UTC(2026, 11, 26, 17)
const vapid = await createVapidKey()
const phone = await createPhone()

let database: ReturnType<typeof createTestDatabase>
let now: number
/** What the push service answers: 0 for nothing at all. */
let status: number
let pushes: {device: string; payload: unknown}[]
beforeEach(() => {
  database = createTestDatabase()
  now = START
  status = 201
  pushes = []
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.stubGlobal('fetch', async (url: string, {body}: {body: Uint8Array<ArrayBuffer>}) => {
    if (!status) throw new TypeError('Failed to fetch')
    pushes.push({device: url.split('/').at(-1)!, payload: JSON.parse(await decrypt(body, phone))})
    return new Response(null, {status})
  })
})

const env = () => ({ASSETS: {fetch}, DB: database.db, VAPID_PRIVATE_KEY: JSON.stringify(vapid)})
const address = (device: string) => `https://web.push.apple.com/${device}`
const subscription = (device: string) => ({endpoint: address(device), keys: phone.keys})
const post = async (path: string, body: object, origin = APP) =>
  (await worker.fetch(new Request(`${APP}/push/reminders/${path}`, {method: 'POST', headers: {origin}, body: JSON.stringify(body)}), env())).status
const set = (id: string, device: string | null, at = START + HOUR) => post('set', {id, at, subscription: device && subscription(device)})
const minute = async () => {
  pushes = []
  await worker.scheduled({cron: EVERY_MINUTE}, env())
  return pushes.map(({device}) => device).sort()
}
const rows = () => database.rows('SELECT id, endpoint, due_at FROM reminders ORDER BY id, endpoint')

it('wakes a device once, when its reminder is due, and tells it nothing but which one', async () => {
  expect(await set(ONE, 'phone')).toBe(204)
  expect(await minute()).toEqual([])
  now += HOUR
  expect(await minute()).toEqual(['phone'])
  expect(pushes[0].payload).toEqual({type: 'reminder', id: ONE})
  expect(rows()).toEqual([])
  expect(await minute()).toEqual([])
})

it('keeps only the time, the device and a random id', async () => {
  await post('set', {id: ONE, at: START + HOUR, subscription: subscription('phone'), roomId: '!secret:x', roomName: 'secret'})
  const [row] = database.rows('SELECT * FROM reminders')
  expect(row).toEqual({id: ONE, endpoint: address('phone'), ...phone.keys, app_origin: APP, due_at: START + HOUR})
})

it('moves and cancels a reminder on every device, whichever says so', async () => {
  await set(ONE, 'phone')
  await set(ONE, 'laptop')
  await set(TWO, 'phone')
  await set(ONE, null, START + 2 * HOUR)
  now += HOUR
  expect(await minute()).toEqual(['phone'])
  expect(rows().map(({due_at}) => due_at)).toEqual([START + 2 * HOUR, START + 2 * HOUR])
  expect(await post('cancel', {id: ONE})).toBe(204)
  now += HOUR
  expect(await minute()).toEqual([])
})

it('stores nothing for a device that isn’t to be woken', async () => {
  expect(await set(ONE, null)).toBe(204)
  expect(rows()).toEqual([])
})

it('forgets one device and leaves the others', async () => {
  await set(ONE, 'phone')
  await set(ONE, 'laptop')
  expect(await post('forget', {endpoint: address('phone')})).toBe(204)
  expect(rows().map(({endpoint}) => endpoint)).toEqual([address('laptop')])
})

it.each([0, 429, 500])('tries again when the push service has trouble (%i), but not for more than a day', async trouble => {
  await set(ONE, 'phone')
  now += HOUR
  status = trouble
  await minute()
  expect(rows()).toHaveLength(1)
  status = 201
  expect(await minute()).toEqual(['phone'])
  await set(ONE, 'phone', now)
  status = trouble
  now += 25 * HOUR
  await minute()
  expect(rows()).toEqual([])
})

it.each([404, 410])('drops everything for a subscription that’s gone (%i)', async gone => {
  await set(ONE, 'phone')
  await set(TWO, 'phone', START + 5 * HOUR)
  now += HOUR
  status = gone
  await minute()
  expect(rows()).toEqual([])
})

it('keeps a reminder that was moved while it was being sent', async () => {
  await set(ONE, 'phone')
  now += HOUR
  const send = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    await set(ONE, 'phone', now + HOUR)
    return send(...args)
  })
  await minute()
  expect(rows().map(({due_at}) => due_at)).toEqual([now + HOUR])
})

it('sends a few at a time, and the rest after that', async () => {
  const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
  for (let n = 0; n < 12; n++) await set(id(n), `phone${n}`)
  now += HOUR
  expect(await minute()).toHaveLength(10)
  expect(await minute()).toHaveLength(2)
})

it('refuses other sites, and what isn’t a reminder', async () => {
  const valid = {id: ONE, at: START + HOUR, subscription: subscription('phone')}
  expect(await post('set', valid, 'https://example.com')).toBe(403)
  for (const bad of [{id: 'one'}, {id: undefined}, {at: '5'}, {at: 1.5}, {at: START + 400 * 24 * HOUR}, {subscription: undefined}, {subscription: {...subscription('x'), endpoint: 'https://example.com/'}}])
    expect(await post('set', {...valid, ...bad}), JSON.stringify(bad)).toBe(400)
  expect([await post('cancel', {id: 5}), await post('forget', {}), await post('nothing', {})]).toEqual([400, 400, 404])
  expect(rows()).toEqual([])
})

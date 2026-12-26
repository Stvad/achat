// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest'
import {createTestDatabase} from './database.testing'
import {createPhone, decrypt} from './decrypt.testing'
import worker from './index'
import {EVERY_MINUTE} from './reminders'
import {createVapidKey} from './webpush'

const APP = 'https://achat.example'
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const [LIST, OTHER_LIST, ONE, TWO] = [id(101), id(102), id(1), id(2)]
const HOUR = 60 * 60 * 1000
const START = Date.UTC(2026, 11, 26, 17)
const vapid = await createVapidKey()
const phone = await createPhone()

let database: ReturnType<typeof createTestDatabase>
let now: number
/** What the push service answers for each device: 0 for nothing at all. */
let answers: Record<string, number>
let pushes: {device: string; payload: unknown}[]
beforeEach(() => {
  database = createTestDatabase()
  now = START
  answers = {}
  pushes = []
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.stubGlobal('fetch', async (url: string, {body}: {body: Uint8Array<ArrayBuffer>}) => {
    const device = url.split('/').at(-1)!
    const status = answers[device] ?? 201
    if (!status) throw new TypeError('Failed to fetch')
    if (status === 201) pushes.push({device, payload: JSON.parse(await decrypt(body, phone))})
    return new Response(null, {status})
  })
})

const env = () => ({ASSETS: {fetch}, DB: database.db, VAPID_PRIVATE_KEY: JSON.stringify(vapid)})
const address = (device: string) => `https://web.push.apple.com/${device}`
const subscription = (device: string) => ({endpoint: address(device), keys: phone.keys})
const post = async (path: string, body: object, origin = APP) =>
  (await worker.fetch(new Request(`${APP}/push/reminders/${path}`, {method: 'POST', headers: {origin}, body: JSON.stringify(body)}), env())).status
type Times = Record<string, number>
const toList = (times: Times) => Object.entries(times).map(([id, at]) => ({id, at}))
const sync = (device: string, revision: number, times: Times, list = LIST) => post('sync', {list, revision, reminders: toList(times), subscription: subscription(device)})
/** From a device with notifications off. */
const tell = (revision: number, times: Times, list = LIST) => post('sync', {list, revision, reminders: toList(times)})
const minute = async () => {
  pushes = []
  await worker.scheduled({cron: EVERY_MINUTE}, env())
  return pushes.map(({device}) => device).sort()
}
const rows = () => database.rows('SELECT id, endpoint, due_at FROM reminders ORDER BY id, endpoint').map(({id, endpoint, due_at}) => [id, (endpoint as string).split('/').at(-1), due_at])
const devices = () => database.rows('SELECT endpoint FROM reminder_devices ORDER BY endpoint').map(({endpoint}) => (endpoint as string).split('/').at(-1))

it('wakes a device once, when its reminder is due, and tells it nothing but which one', async () => {
  expect(await sync('phone', 1, {[ONE]: START + HOUR})).toBe(200)
  expect(await minute()).toEqual([])
  now += HOUR
  expect(await minute()).toEqual(['phone'])
  expect(pushes[0].payload).toEqual({type: 'reminder', id: ONE})
  expect(await minute()).toEqual([])
  expect(await sync('phone', 1, {[ONE]: START + HOUR}), 'it’s still in the list until it’s dealt with').toBe(200)
  expect(await minute()).toEqual([])
})

it('keeps only the times, the device and random ids', async () => {
  await post('sync', {list: LIST, revision: 3, subscription: subscription('phone'), roomName: 'secret', reminders: [{id: ONE, at: START + HOUR, roomId: '!secret:x'}]})
  expect(database.rows('SELECT * FROM reminders')).toEqual([{list: LIST, id: ONE, endpoint: address('phone'), due_at: START + HOUR, tried_at: null}])
  expect(database.rows('SELECT * FROM reminder_devices')).toEqual([{list: LIST, endpoint: address('phone'), ...phone.keys, app_origin: APP, revision: 3}])
})

it('wakes all of a person’s devices, whichever set, moved or removed it, and those of nobody else', async () => {
  await sync('phone', 1, {})
  await sync('friend', 1, {[TWO]: START + HOUR}, OTHER_LIST)
  await sync('laptop', 2, {[ONE]: START + HOUR})
  now += HOUR
  expect(await minute()).toEqual(['friend', 'laptop', 'phone'])
  await sync('phone', 3, {[ONE]: now + HOUR})
  expect(rows()).toEqual([[ONE, 'laptop', now + HOUR], [ONE, 'phone', now + HOUR]])
  await sync('laptop', 4, {[ONE]: now + 2 * HOUR})
  expect(rows()).toEqual([[ONE, 'laptop', now + 2 * HOUR], [ONE, 'phone', now + 2 * HOUR]])
  await sync('phone', 5, {})
  expect(rows()).toEqual([])
})

it('doesn’t let a device with an old list undo what others changed since', async () => {
  await sync('phone', 5, {[ONE]: START + HOUR, [TWO]: START + 2 * HOUR})
  expect(await sync('laptop', 4, {[ONE]: START + 9 * HOUR})).toBe(200)
  expect(rows()).toEqual([[ONE, 'phone', START + HOUR], [TWO, 'phone', START + 2 * HOUR]])
  await sync('laptop', 5, {[ONE]: START + HOUR, [TWO]: START + 2 * HOUR})
  expect(rows()).toHaveLength(4)
})

it('goes by the newest list any device ever sent, whoever sends an old one again', async () => {
  await sync('phone', 4, {[ONE]: START + HOUR})
  await sync('laptop', 5, {})
  for (let again = 0; again < 2; again++) await sync('laptop', 4, {[ONE]: START + HOUR})
  expect(rows(), 'a laptop that restarted before it heard of its own change').toEqual([])
  await post('forget', {list: LIST, endpoint: address('laptop')})
  await sync('phone', 4, {[ONE]: START + HOUR})
  expect(rows(), 'a phone that hasn’t heard of what a device did that is gone').toEqual([])
})

it('takes changes over from a device that isn’t to be woken, and keeps nothing of it', async () => {
  expect(await tell(1, {[ONE]: START + HOUR})).toBe(200)
  expect([rows(), devices()], 'nobody is to be woken').toEqual([[], []])
  await sync('phone', 2, {[ONE]: START + HOUR, [TWO]: START + HOUR})
  await tell(3, {[TWO]: START + 2 * HOUR, [id(3)]: START + 3 * HOUR})
  expect(rows()).toEqual([[TWO, 'phone', START + 2 * HOUR], [id(3), 'phone', START + 3 * HOUR]])
  expect(devices()).toEqual(['phone'])
})

it('lets two devices tell it in any order, whether they are to be woken or not', async () => {
  await sync('phone', 5, {[ONE]: START + HOUR})
  await tell(4, {[ONE]: START + 9 * HOUR, [TWO]: START + HOUR})
  expect(rows(), 'an old list').toEqual([[ONE, 'phone', START + HOUR]])
  await tell(6, {})
  await sync('phone', 5, {[ONE]: START + HOUR})
  expect(rows(), 'a phone that hasn’t heard yet').toEqual([])
})

it('says whom it wakes, and changes anything, only for someone who knows the list', async () => {
  const wakes = async (list: string) => (await worker.fetch(new Request(`${APP}/push/reminders/sync`,
    {method: 'POST', headers: {origin: APP}, body: JSON.stringify({list, revision: 9, reminders: []})}), env())).json()
  await sync('phone', 1, {[ONE]: START + HOUR})
  expect(await wakes(OTHER_LIST)).toEqual({devices: []})
  expect(await post('forget', {list: OTHER_LIST, key: phone.keys.p256dh})).toBe(204)
  expect([rows(), devices()]).toEqual([[[ONE, 'phone', START + HOUR]], ['phone']])
  expect(await wakes(LIST)).toEqual({devices: [phone.keys.p256dh]})
})

it('forgets a device by its push key, but not one that has a new key by now', async () => {
  await sync('phone', 1, {[ONE]: START + HOUR})
  await post('sync', {list: LIST, revision: 1, reminders: [], subscription: {...subscription('phone'), keys: (await createPhone()).keys}})
  const before = [rows(), devices()]
  await post('forget', {list: LIST, key: phone.keys.p256dh})
  expect([rows(), devices()]).toEqual(before)
  await sync('phone', 1, {[ONE]: START + HOUR})
  await post('forget', {list: LIST, key: phone.keys.p256dh})
  expect([rows(), devices()]).toEqual([[], []])
})

it('forgets one device, but only for someone who knows its list', async () => {
  await sync('phone', 1, {[ONE]: START + HOUR})
  await sync('laptop', 1, {[ONE]: START + HOUR})
  await post('forget', {list: OTHER_LIST, endpoint: address('phone')})
  expect(devices()).toEqual(['laptop', 'phone'])
  expect(await post('forget', {list: LIST, endpoint: address('phone')})).toBe(204)
  expect(devices()).toEqual(['laptop'])
  expect(rows()).toEqual([[ONE, 'laptop', START + HOUR]])
})

it.each([0, 429, 500])('tries again when the push service has trouble (%i), but not for more than a day', async trouble => {
  await sync('phone', 1, {[ONE]: START + HOUR, [TWO]: START + 2 * HOUR})
  now += HOUR
  answers = {phone: trouble}
  await minute()
  expect(rows()).toHaveLength(2)
  answers = {}
  expect(await minute()).toEqual(['phone'])
  answers = {phone: trouble}
  now += 26 * HOUR
  await minute()
  expect(rows()).toEqual([])
  expect(devices()).toEqual(['phone'])
})

it('isn’t held up by others that fail again and again', async () => {
  for (let n = 0; n < 10; n++) {
    await sync(`broken${n}`, 1, {[id(n + 10)]: START + HOUR + 1}, id(n + 200))
    answers[`broken${n}`] = 0
  }
  await sync('phone', 1, {[ONE]: START + HOUR})
  now += HOUR + 1
  await minute()
  await sync('phone', 2, {[TWO]: now + 1})
  now += 1
  expect(await minute()).toEqual(['phone'])
})

it.each([404, 410])('drops a device whose subscription is gone (%i)', async gone => {
  await sync('phone', 1, {[ONE]: START + HOUR, [TWO]: START + 5 * HOUR})
  now += HOUR
  answers = {phone: gone}
  await minute()
  expect([rows(), devices()]).toEqual([[], []])
})

it('keeps a reminder that was moved while it was being sent', async () => {
  await sync('phone', 1, {[ONE]: START + HOUR})
  now += HOUR
  const send = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    await sync('phone', 2, {[ONE]: now + HOUR})
    return send(...args)
  })
  await minute()
  expect(rows()).toEqual([[ONE, 'phone', now + HOUR]])
})

it('sends a few at a time, and the rest after that', async () => {
  await sync('phone', 1, Object.fromEntries(Array.from({length: 12}, (_, n) => [id(n), START + HOUR])))
  now += HOUR
  expect(await minute()).toHaveLength(10)
  expect(await minute()).toHaveLength(2)
})

it('takes a hundred, and stops taking more once the table is full', async () => {
  const hundred = (from: number) => Object.fromEntries(Array.from({length: 100}, (_, n) => [id(from + n), START + 1000 * HOUR]))
  for (let person = 0; person < 10; person++) expect(await sync(`phone${person}`, 1, hundred(1000 * person), id(900_000 + person))).toBe(200)
  expect(await sync('one more', 1, {}, id(999_999))).toBe(409)
  const [first, second] = Object.keys(hundred(0))
  expect(await sync('phone0', 2, {[first]: START + HOUR, [second]: START + 1000 * HOUR}, id(900_000))).toBe(409)
  expect(rows().filter(([, device]) => device === 'phone0'), 'what’s moved or removed must not ring as before')
    .toEqual([[first, 'phone0', START + HOUR], [second, 'phone0', START + 1000 * HOUR]])
  expect(await sync('one more', 1, {}, id(999_999))).toBe(200)
})

it('refuses other sites, and what isn’t a list of reminders', async () => {
  const valid = {list: LIST, revision: 1, reminders: [{id: ONE, at: START + HOUR}], subscription: subscription('phone')}
  expect(await post('sync', valid, 'https://example.com')).toBe(403)
  for (const bad of [{list: 'one'}, {revision: undefined}, {revision: -1}, {revision: 1.5}, {reminders: undefined}, {reminders: [{id: 'one', at: 1}]}, {reminders: [{id: ONE, at: '5'}]}, {reminders: [null]},
    {reminders: Array.from({length: 101}, (_, n) => ({id: id(n), at: 1}))}, {subscription: null}, {subscription: {...subscription('x'), endpoint: 'https://example.com/'}}])
    expect(await post('sync', {...valid, ...bad}), JSON.stringify(bad)).toBe(400)
  expect([await post('forget', {endpoint: address('phone')}), await post('forget', {list: LIST}), await post('forget', {list: LIST, key: 5}), await post('nothing', {})]).toEqual([400, 400, 400, 404])
  expect([rows(), devices()]).toEqual([[], []])
})

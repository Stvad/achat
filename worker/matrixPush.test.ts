// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {createTestDatabase} from './database.testing'
import {createPhone, decrypt} from './decrypt.testing'
import worker from './index'
import {createVapidKey} from './webpush'

const APP = 'https://achat.example'
const phone = await createPhone()
const vapid = await createVapidKey()
const ENDPOINT = 'https://web.push.apple.com/abc'

let pushes: {url: string; init: RequestInit}[]
let answers: (number | 'no answer')[]
beforeEach(() => {
  pushes = []
  answers = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    pushes.push({url, init})
    const answer = answers.shift() ?? 201
    if (answer === 'no answer') throw new TypeError('Failed to fetch')
    return new Response(null, {status: answer})
  })
})

const device = (over: object = {}) => ({
  app_id: 'dev.achat.web', pushkey: phone.keys.p256dh, pushkey_ts: 1, data: {format: 'event_id_only', endpoint: ENDPOINT, auth: phone.keys.auth}, ...over,
})
const notification = (over: object = {}) => ({event_id: '$event', room_id: '!room:x', prio: 'high', counts: {unread: 2}, devices: [device()], ...over})
// No Origin header: homeservers aren't browsers.
const call = async (body: unknown) => {
  const response = await worker.fetch(new Request(`${APP}/_matrix/push/v1/notify`, {method: 'POST', body: JSON.stringify(body)}), {
    ASSETS: {fetch}, DB: createTestDatabase().db, VAPID_PRIVATE_KEY: JSON.stringify(vapid),
  })
  return {status: response.status, body: await response.json().catch(() => null) as {rejected: string[]} | null}
}

describe('the Matrix push gateway', () => {
  it('passes on the room and the unread count, and nothing else it was told', async () => {
    const told = notification({sender: '@bob:x', sender_display_name: 'Bob', room_name: 'Dinner', content: {body: 'secret'}})
    expect(await call({notification: told})).toEqual({status: 200, body: {rejected: []}})
    expect(pushes.map(push => push.url)).toEqual([ENDPOINT])
    expect(JSON.parse(await decrypt(pushes[0].init.body as Uint8Array<ArrayBuffer>, phone))).toEqual({type: 'message', roomId: '!room:x', eventId: '$event', unread: 2})
  })

  it('hurries every message, also one that the homeserver gives a low priority', async () => {
    for (const prio of ['high', 'low', undefined]) await call({notification: notification({prio})})
    expect(pushes.map(({init}) => new Headers(init.headers).get('urgency'))).toEqual(['high', 'high', 'high'])
  })

  it('sends nothing when only the unread count changed', async () => {
    expect(await call({notification: notification({event_id: undefined, room_id: undefined, counts: {unread: 0}})}))
      .toEqual({status: 200, body: {rejected: []}})
    expect(pushes).toEqual([])
  })

  it('tells the homeserver to forget a device whose subscription is gone', async () => {
    for (const status of [404, 410]) {
      answers = [status]
      expect(await call({notification: notification()})).toEqual({status: 200, body: {rejected: [phone.keys.p256dh]}})
    }
  })

  it('never calls anything but a push service', async () => {
    const elsewhere = device({data: {endpoint: 'https://example.com/hook', auth: phone.keys.auth}})
    expect(await call({notification: notification({devices: [elsewhere]})})).toEqual({status: 200, body: {rejected: [phone.keys.p256dh]}})
    expect(pushes).toEqual([])
  })

  it('asks to be called again after an error that may pass, and forgets nobody', async () => {
    for (const answer of ['no answer', 429, 503] as const) {
      answers = [answer]
      expect(await call({notification: notification()})).toEqual({status: 502, body: {rejected: []}})
    }
  })

  it('keeps a device the push service refused for another reason', async () => {
    answers = [403]
    expect(await call({notification: notification()})).toEqual({status: 200, body: {rejected: []}})
  })

  it('refuses malformed calls and long lists of devices', async () => {
    expect((await call({})).status).toBe(400)
    expect((await call({notification: notification({devices: Array(11).fill({pushkey: 'x'})})})).status).toBe(400)
    expect(pushes).toEqual([])
  })
})

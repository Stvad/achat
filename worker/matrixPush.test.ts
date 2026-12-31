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
const call = (body: unknown) => callWith(JSON.stringify(body))
const callWith = async (body: string) => {
  const response = await worker.fetch(new Request(`${APP}/_matrix/push/v1/notify`, {method: 'POST', body}), {
    ASSETS: {fetch}, DB: createTestDatabase().db, VAPID_PRIVATE_KEY: JSON.stringify(vapid),
  })
  return {status: response.status, body: await response.json().catch(() => null) as {rejected: string[]} | null}
}

describe('the Matrix push gateway', () => {
  const passedOn = async (over: object) => {
    pushes = []
    expect(await call({notification: notification(over)})).toEqual({status: 200, body: {rejected: []}})
    expect(pushes.map(push => push.url)).toEqual([ENDPOINT])
    return JSON.parse(await decrypt(pushes[0].init.body as Uint8Array<ArrayBuffer>, phone)) as Record<string, unknown> & {event?: {type: string; content: {body?: string}}}
  }
  const base = {type: 'message', roomId: '!room:x', eventId: '$event', unread: 2, sentAt: expect.any(Number) as number}
  const from = {sender: '@bob:x', sender_display_name: 'Bob', room_name: 'Dinner'}
  const [sender, room, threadId] = [{id: '@bob:x', name: 'Bob'}, 'Dinner', null]

  it('passes on only the ids and the unread count when it’s told nothing more', async () => {
    expect(await passedOn({})).toEqual(base)
  })

  it('passes on who wrote, where, and what', async () => {
    const content = {msgtype: 'm.image', body: 'At the lake', format: 'org.matrix.custom.html', formatted_body: '<b>At</b> the lake', filename: 'lake.jpg', url: 'mxc://x/y', info: {}, 'm.mentions': {}, 'm.relates_to': {'m.in_reply_to': {event_id: '$other'}}}
    expect(await passedOn({...from, type: 'm.room.message', content})).toEqual({...base, threadId, sender, room,
      event: {type: 'm.room.message', content: {msgtype: 'm.image', body: 'At the lake', format: 'org.matrix.custom.html', filename: 'lake.jpg', 'm.relates_to': {'m.in_reply_to': {}}}}})
  })

  it('passes on who is mentioned, of many only the first', async () => {
    const mentions = async (value: unknown) => ((await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.text', body: 'Hi', 'm.mentions': value}})).event!.content as Record<string, unknown>)['m.mentions']
    expect(await mentions({user_ids: ['@ann:x', 7, '', '@cem:x'], room: true})).toEqual({user_ids: ['@ann:x', '@cem:x']})
    expect(await mentions({user_ids: Array.from({length: 500}, (_, i) => `@${i}:x`)})).toEqual({user_ids: Array.from({length: 10}, (_, i) => `@${i}:x`)})
    for (const nobody of [{}, null, 'x', {user_ids: '@ann:x'}, {user_ids: []}]) expect(await mentions(nobody)).toBeUndefined()
  })

  it('leaves out who is mentioned before what was said, if both are too long for a push', async () => {
    const long = Array.from({length: 10}, (_, i) => `@${i}${'x'.repeat(240)}:x`)
    const {event} = await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.text', body: '字'.repeat(500), 'm.mentions': {user_ids: long}}})
    expect(event!.content).toEqual({msgtype: 'm.text', body: '字'.repeat(500)})
  })

  it('passes on an encrypted message as it is, for the device to read', async () => {
    const content = {algorithm: 'm.megolm.v1.aes-sha2', session_id: 'session', ciphertext: 'AwgAEn'}
    expect(await passedOn({...from, type: 'm.room.encrypted', content: {...content, device_id: 'PHONE', sender_key: 'key'}})).toEqual({...base, threadId, sender, room, event: {type: 'm.room.encrypted', content}})
  })

  it('says that words are hidden, and passes on nothing else of formatted text', async () => {
    const content = async (formatted_body: unknown) => (await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.text', body: 'It was Sam', formatted_body}})).event!.content
    for (const html of ['It was <span data-mx-spoiler>Sam</span>', '<SPAN DATA-MX-SPOILER="end">Sam</SPAN>']) expect(await content(html)).toEqual({msgtype: 'm.text', body: 'It was Sam', formatted_body: '<span data-mx-spoiler>'})
    for (const html of ['It was <b>Sam</b>', {}, undefined]) expect(await content(html)).toEqual({msgtype: 'm.text', body: 'It was Sam'})
  })

  it('cuts a caption and a file’s name alike, because a text that’s the name isn’t shown', async () => {
    const name = `${'long '.repeat(150)}.jpg`
    const {body, filename}: {body?: string; filename?: string} = (await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.image', body: name, filename: name}})).event!.content
    expect(body).toBe(filename)
  })

  it('still says who and where if the message doesn’t fit', async () => {
    expect((await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.text', body: 'é'.repeat(5000)}})).event!.content.body).toBe(`${'é'.repeat(500)}…`)
    expect((await passedOn({...from, type: 'm.room.message', content: {msgtype: 'm.text', body: 'letters '.repeat(100)}})).event!.content.body, 'up to between two words').toBe(`${'letters '.repeat(61)}letters…`)
    expect(await passedOn({...from, type: 'm.room.encrypted', content: {ciphertext: 'x'.repeat(5000)}})).toEqual({...base, threadId, sender, room})
  })

  it('says which thread a message is in, encrypted or not, and however long', async () => {
    const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: '$first', is_falling_back: true, 'm.in_reply_to': {event_id: '$other'}}}
    for (const [type, content] of [['m.room.message', {body: 'Hi'}], ['m.room.encrypted', {}], ['m.room.encrypted', {ciphertext: 'x'.repeat(5000)}]] as const)
      expect(await passedOn({...from, type, content: {...content, ...inThread}})).toMatchObject({threadId: '$first'})
    for (const relation of [{rel_type: 'm.replace', event_id: '$first'}, {rel_type: 'm.thread', event_id: 'room'}, {rel_type: 'm.thread', event_id: {}}, {rel_type: 'm.thread', event_id: `$${'x'.repeat(255)}`}, null])
      expect(await passedOn({...from, type: 'm.room.message', content: {'m.relates_to': relation}}), JSON.stringify(relation)).toMatchObject({threadId: null})
  })

  it('passes on what somebody reacted with, and to which message, but not that it’s in no thread', async () => {
    const relation = {rel_type: 'm.annotation', event_id: '$mine', key: '👍'}
    const reaction = (content: object) => passedOn({...from, type: 'm.reaction', content})
    const pushed = await reaction({'m.relates_to': relation, 'dev.achat.reacts_to': '@me:x', other: 'x'})
    expect(pushed).toEqual({...base, sender, room, event: {type: 'm.reaction', content: {'m.relates_to': {event_id: '$mine', key: '👍'}, 'dev.achat.reacts_to': '@me:x'}}})
    expect((await reaction({'m.relates_to': {event_id: {}, key: 'x'.repeat(5000)}, 'dev.achat.reacts_to': []})).event!.content).toEqual({'m.relates_to': {key: 'x'.repeat(100)}})
    expect((await reaction({'m.relates_to': null})).event!.content).toEqual({'m.relates_to': {}})
  })

  it('takes the largest message there is, because a homeserver repeats a call that is refused, and nothing else gets through', async () => {
    const [largest, escaped] = [65_000, '\\u00e9']
    const body = JSON.stringify({notification: notification({...from, type: 'm.room.message', content: {body: 'TEXT'}})}).replace('TEXT', escaped.repeat(largest))
    expect((await callWith(body)).status).toBe(200)
    expect(pushes).toHaveLength(1)
  })

  it('takes the longest ids there are, too', async () => {
    const long = (sign: string) => sign + '\u0001'.repeat(254) // six bytes each in a push
    const ids = {event_id: long('$'), room_id: long('!'), type: 'm.room.message', content: {'m.relates_to': {rel_type: 'm.thread', event_id: long('$')}}}
    expect(await passedOn(ids)).toEqual({...base, roomId: long('!'), eventId: long('$')})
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

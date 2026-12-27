// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createTestDatabase} from './database.testing'
import {createPhone, decrypt} from './decrypt.testing'
import worker from './index'
import {notify} from './matrixPush'
import {createVapidKey, encrypt, parseTarget} from './webpush'

// Anyone on the internet may call the push gateway. Whatever they send, it answers, calls nothing but
// push services, and passes on no more than it should. What it sends can be read by the phone it's for.

const [phone, stranger, vapid] = [await createPhone(), await createPhone(), await createVapidKey()]
const APP = 'https://achat.example'
const SERVICES = /^https:\/\/(fcm\.googleapis\.com|[^/@:]*\.push\.apple\.com|[^/@:]*\.push\.services\.mozilla\.com)\//

fuzz('what is sent to a phone can be read there and nowhere else', 40, fc.asyncProperty(
  fc.oneof(fc.string({unit: 'binary', maxLength: 300}), fc.string({unit: 'binary-ascii', minLength: 3900, maxLength: 3993})), async payload => {
    const body = await encrypt(new TextEncoder().encode(payload), phone.keys)
    expect(await decrypt(body, phone)).toBe(payload)
    await expect(decrypt(body, stranger)).rejects.toThrow()
  }))

const word = fc.string({unit: 'binary', maxLength: 20})
const host = fc.constantFrom('fcm.googleapis.com', 'web.push.apple.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'example.com', 'localhost', '127.0.0.1', 'evil.com')
const glue = fc.constantFrom('', '.', '@', ':', '/', '\\', '#', '?', '%', '%2e', '%00', '\t', '\n', '。', ':443', ':8443', 'a:b@')
const endpoint = fc.oneof(
  fc.constantFrom('https://web.push.apple.com/abc', 'https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com:8443/abc', 'https://me@web.push.apple.com/abc', 'http://web.push.apple.com/abc'),
  fc.tuple(fc.constantFrom('https://', 'http://', 'HTTPS:\\\\', 'https:', '//', 'ftp://', ''), fc.array(fc.oneof(host, glue, host, word), {maxLength: 5})).map(([start, rest]) => start + rest.join('')),
)
const anything = fc.anything()
const keyText = fc.oneof({weight: 5, arbitrary: fc.constant(phone.keys.p256dh)}, fc.constant(phone.keys.auth), word, anything)
const authText = fc.oneof({weight: 5, arbitrary: fc.constant(phone.keys.auth)}, word, anything)

fuzz('only the address of a push service is ever accepted', 300, fc.asyncProperty(endpoint, async given => {
  const target = await parseTarget({endpoint: given, keys: phone.keys})
  if (target) expect(new URL(target.endpoint).href).toMatch(SERVICES)
}))

const device = fc.oneof({weight: 5, arbitrary: fc.record({app_id: word, pushkey: keyText, data: fc.oneof({weight: 5, arbitrary: fc.record({endpoint: fc.oneof(endpoint, anything), auth: authText})}, anything)}, {requiredKeys: []})}, anything)
const id = fc.oneof({weight: 5, arbitrary: fc.string({unit: 'binary', minLength: 1, maxLength: 300})}, anything)
const secret = 'what nobody else may read'
const notification = fc.record({
  event_id: id, room_id: id, counts: fc.oneof(fc.record({unread: fc.oneof(fc.integer(), anything)}), anything), prio: fc.oneof(fc.constantFrom('high', 'low'), anything),
  devices: fc.oneof({weight: 8, arbitrary: fc.array(device, {maxLength: 4})}, fc.array(device, {minLength: 11, maxLength: 12}), anything),
  type: fc.oneof(fc.constantFrom('m.room.message', 'm.room.encrypted'), anything), sender: id, sender_display_name: fc.oneof(word, anything), room_name: fc.oneof(word, anything),
  content: fc.oneof(anything, fc.record({msgtype: anything, body: fc.oneof(word, fc.string({unit: 'binary', maxLength: 5000}), anything), ciphertext: anything, 'm.relates_to': anything})
    .map(content => ({...content, url: secret, 'm.relates_to': {event_id: secret, 'm.in_reply_to': {event_id: secret}}}))
    .chain(content => fc.option(fc.oneof(id, word.map(rest => `$${rest}`))).map(thread => (thread === null ? content : {...content, 'm.relates_to': {...content['m.relates_to'], rel_type: 'm.thread', event_id: thread}})))),
}, {requiredKeys: ['devices']})

fuzz('the gateway answers any call, and passes on nothing it needn’t', 200, fc.asyncProperty(
  fc.oneof({weight: 10, arbitrary: notification}, anything), fc.array(fc.constantFrom(201, 404, 410, 429, 500, 0), {minLength: 4, maxLength: 4}), async (given, answers) => {
    const calls: {url: string; body: Uint8Array<ArrayBuffer>; answer: number}[] = []
    const fetcher = (async (url: string, {body}: {body: Uint8Array<ArrayBuffer>}) => {
      const answer = answers[calls.length]
      calls.push({url, body, answer})
      if (!answer) throw new TypeError('Failed to fetch')
      return new Response(null, {status: answer})
    }) as unknown as typeof fetch
    const {status, body: {rejected}} = await notify({notification: given}, vapid, APP, fetcher)
    expect([200, 400, 502]).toContain(status)
    // An error makes the homeserver call again, which must happen only if that can help.
    expect(status === 502).toBe(calls.some(({answer}) => [0, 429, 500].includes(answer)))
    expect(rejected.every(key => typeof key === 'string')).toBe(true)
    for (const {url, body} of calls) {
      expect(new URL(url).href).toMatch(SERVICES)
      const payload = await decrypt(body, phone)
      expect(payload).not.toContain(secret)
      const {sender, room, event, threadId, ...sent} = JSON.parse(payload) as Record<string, unknown>
      expect(sent).toEqual({type: 'message', roomId: (given as {room_id: string}).room_id, eventId: (given as {event_id: string}).event_id, unread: expect.any(Number)})
      if (threadId !== undefined && threadId !== null) expect(threadId).toMatch(/^\$/)
      for (const named of [sender, event]) expect([undefined, 'object']).toContain(named && typeof named)
      expect([undefined, 'string']).toContain(room && typeof room)
    }
  }))

fuzz('the Worker answers any request to it', 150, fc.asyncProperty(
  fc.constantFrom('GET', 'POST', 'PUT'), fc.constantFrom('/push/key', '/_matrix/push/v1/notify', '/push/test/subscribe', '/push/test/lost', '/push/test/received', '/push/test/unsubscribe', '/push/x'),
  fc.oneof(fc.json(), word, fc.record({id: anything, deviceId: anything, pingId: anything, label: anything, subscription: anything, notification: anything}, {requiredKeys: []}).map(value => {
    try {
      return JSON.stringify(value) ?? ''
    } catch {
      return '' // a BigInt
    }
  })), fc.boolean(), async (method, path, body, ours) => {
    const request = new Request(APP + path, {method, headers: ours ? {origin: APP} : {}, body: method === 'GET' ? undefined : body})
    const {status} = await worker.fetch(request, {ASSETS: {fetch}, DB: createTestDatabase().db, VAPID_PRIVATE_KEY: JSON.stringify(vapid)})
    expect(status).toBeGreaterThanOrEqual(200)
    expect(status).toBeLessThan(500)
  }))

// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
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

const device = fc.oneof({weight: 5, arbitrary: fc.record({app_id: word, pushkey: keyText, data: fc.oneof({weight: 5, arbitrary: fc.record({endpoint: fc.oneof(fc.constant('https://web.push.apple.com/abc'), endpoint, anything), auth: authText})}, anything)})}, anything)
const id = fc.oneof({weight: 5, arbitrary: fc.string({unit: 'binary', minLength: 1, maxLength: 100})}, anything)
const secret = 'what nobody else may read'
const notification = fc.record({
  event_id: id, room_id: id, counts: fc.oneof(fc.record({unread: fc.oneof(fc.integer(), anything)}), anything), prio: fc.oneof(fc.constantFrom('high', 'low'), anything),
  devices: fc.oneof({weight: 8, arbitrary: fc.array(device, {maxLength: 4})}, fc.array(device, {minLength: 11, maxLength: 12}), anything),
  type: fc.oneof(fc.constantFrom('m.room.message', 'm.room.encrypted'), anything), sender: id, sender_display_name: fc.oneof(word, anything), room_name: fc.oneof(word, anything),
  content: fc.oneof(anything, fc.record({msgtype: anything, body: fc.oneof(word, anything), ciphertext: anything, 'm.relates_to': anything})
    .map(content => ({...content, url: secret, 'm.relates_to': {event_id: secret, 'm.in_reply_to': {event_id: secret}}}))
    .chain(content => fc.option(fc.oneof(id, word.map(rest => `$${rest}`))).map(thread => (thread === null ? content : {...content, 'm.relates_to': {...content['m.relates_to'], rel_type: 'm.thread', event_id: thread}})))),
}, {requiredKeys: ['devices', 'event_id', 'room_id']})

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
      expect(sent).toEqual({type: 'message', roomId: (given as {room_id: string}).room_id, eventId: (given as {event_id: string}).event_id, unread: expect.any(Number), sentAt: expect.any(Number)})
      if (threadId !== undefined && threadId !== null) expect(threadId).toMatch(/^\$/)
      for (const named of [sender, event]) expect([undefined, 'object']).toContain(named && typeof named)
      expect([undefined, 'string']).toContain(room && typeof room)
      if (sender) expect(sender).toMatchObject({id: expect.any(String)})
    }
  }))

const phones = await Promise.all(Array.from({length: 11}, createPhone))
// Characters that need from one to six bytes in a push.
const UNITS = ['a', 'é', '"', '漢', '\u{1F600}', '\u0001', '\ud800']
const words = (maxLength: number) => fc.tuple(fc.constantFrom(...UNITS), fc.nat(maxLength)).map(([unit, count]) => unit.repeat(count))
const message = fc.oneof(
  fc.record({type: fc.constant('m.room.message'), body: words(1000), filename: fc.option(words(1000), {nil: undefined})}),
  fc.record({type: fc.constant('m.room.encrypted'), ciphertext: fc.nat(5000).map(length => 'A'.repeat(length))}))
/** So many bytes fit beside the longest names there are. */
const SURELY_FITS = 2000

fuzz('each device hears who wrote and where, and all of the message that fits', 60, fc.asyncProperty(
  message, words(120), words(120), fc.constantFrom(null, 'not an id', '$first', `$${'x'.repeat(254)}`), fc.boolean(), fc.integer(),
  fc.array(fc.record({isKnown: mostly, answer: fc.constantFrom(201, 201, 201, 403, 404, 410, 429, 500, 0)}), {minLength: 1, maxLength: phones.length}),
  async ({type, ...parts}, name, room, thread, isReply, unread, devices) => {
    const heard = new Map<number, string>()
    const fetcher = (async (url: string, {body}: {body: Uint8Array<ArrayBuffer>}) => {
      const i = Number(url.slice('https://web.push.apple.com/'.length))
      heard.set(i, await decrypt(body, phones[i]))
      if (!devices[i].answer) throw new TypeError('Failed to fetch')
      return new Response(null, {status: devices[i].answer})
    }) as unknown as typeof fetch
    const {status, body: {rejected}} = await notify({notification: {
      event_id: '$event', room_id: '!room:x', type, sender: '@bob:x', sender_display_name: name, room_name: room, counts: {unread},
      content: {...parts, url: secret, sender_key: secret, 'm.relates_to': {...(thread && {rel_type: 'm.thread', event_id: thread}), ...(isReply && {'m.in_reply_to': {event_id: secret}})}},
      devices: devices.map(({isKnown}, i) => ({pushkey: phones[i].keys.p256dh, data: {endpoint: `https://${isKnown ? 'web.push.apple.com' : 'example.com'}/${i}`, auth: phones[i].keys.auth}})),
    }}, vapid, APP, fetcher)
    if (devices.length > 10) return void expect([status, heard.size]).toEqual([400, 0])

    const those = (is: (device: typeof devices[number]) => boolean) => devices.flatMap((device, i) => (is(device) ? [i] : []))
    expect([...heard.keys()].sort((a, b) => a - b)).toEqual(those(({isKnown}) => isKnown))
    expect(status).toBe(those(({isKnown, answer}) => isKnown && [429, 500, 0].includes(answer)).length ? 502 : 200)
    expect(rejected).toEqual(those(({isKnown, answer}) => !isKnown || [404, 410].includes(answer)).map(i => phones[i].keys.p256dh))
    const start = (text: string, length: number) => [...text].slice(0, length).join('') || undefined
    /** Whole, or as far as between two words, with a sign that there was more. */
    const mostOf = (text = '') => (text ? expect.toSatisfy((some: unknown) => some === text || (
      typeof some === 'string' && [...text].length > 500 && some.endsWith('…') && text.startsWith(some.slice(0, -1)) && /^\s*\S{0,30}$/.test(start(text, 500)!.slice(some.length - 1)))) : undefined)
    // What's encrypted can be read whole or not at all.
    const shown = 'ciphertext' in parts ? parts : {body: mostOf(parts.body), filename: mostOf(parts.filename)}
    const longest = 'ciphertext' in parts ? parts : {body: start(parts.body, 501), filename: start(parts.filename ?? '', 501)}
    for (const payload of heard.values()) {
      const {event, ...rest} = JSON.parse(payload) as {event?: object}
      expect(rest).toEqual({type: 'message', roomId: '!room:x', eventId: '$event', unread, sentAt: expect.any(Number), threadId: thread?.startsWith('$') ? thread : null, sender: {id: '@bob:x', name: start(name, 100)}, room: start(room, 100)})
      if (event) expect(event).toEqual({type, content: {...shown, ...(isReply && {'m.relates_to': {'m.in_reply_to': {}}})}})
      else expect(new TextEncoder().encode(JSON.stringify(longest)).length).toBeGreaterThan(SURELY_FITS)
    }
  }))

fuzz('the Worker answers any request to it', 100, fc.asyncProperty(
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

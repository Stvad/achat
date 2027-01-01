// @vitest-environment node
// public/sw/decrypt.js against messages made here, the slow way the specification describes. That it
// can read the engine's real keys is for the browser scenario `notifications`.
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

const [ROOM, BOB] = ['!room:x', '@bob:x']
const {subtle} = crypto
const base64 = data => Buffer.from(data).toString('base64').replaceAll('=', '')
const hmac = async (key, data) => new Uint8Array(await subtle.sign('HMAC', await subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), data))

/** One message further. A part that starts anew takes its value from the slowest one that moves. */
const advance = async (parts, counter) => {
  const slowest = [0, 1, 2, 3].find(part => counter % 256 ** (3 - part) === 0)
  const from = parts[slowest]
  return Promise.all(parts.map((part, i) => (i < slowest ? part : hmac(from, new Uint8Array([i])))))
}
const varint = value => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))]

const signing = await subtle.generateKey('Ed25519', true, ['sign', 'verify'])
const signer = base64(await subtle.exportKey('raw', signing.publicKey))

const encrypt = async (parts, index, event) => {
  const secret = await subtle.importKey('raw', Buffer.concat(parts), 'HKDF', false, ['deriveBits'])
  const keys = new Uint8Array(await subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: Buffer.from('MEGOLM_KEYS')}, secret, 640))
  const aes = await subtle.importKey('raw', keys.slice(0, 32), 'AES-CBC', false, ['encrypt'])
  const text = new Uint8Array(await subtle.encrypt({name: 'AES-CBC', iv: keys.slice(64)}, aes, Buffer.from(JSON.stringify(event))))
  const start = new Uint8Array([3, 8, ...varint(index), 18, ...varint(text.length), ...text])
  const signed = Buffer.concat([start, (await hmac(keys.slice(32, 64), start)).slice(0, 8)])
  return Buffer.concat([signed, new Uint8Array(await subtle.sign('Ed25519', signing.privateKey, signed))])
}

/** The real file, with a database that holds `session`. */
const reader = session => {
  const request = result => {
    const made = {result}
    queueMicrotask(() => made.onsuccess())
    return made
  }
  const row = session && {pickled_session: base64(JSON.stringify(session))}
  const store = {get: key => request(key === `${ROOM}\u001D${signer}` ? row : undefined)}
  const indexedDB = {databases: async () => [{name: 'achat::matrix-sdk-crypto-meta'}, {name: 'achat::matrix-sdk-crypto'}],
    open: name => request({name, close() {}, transaction: () => ({objectStore: () => store})})}
  const self = {}
  new Function('self', 'indexedDB', readFileSync('public/sw/decrypt.js', 'utf8'))(self, indexedDB)
  return self.decryptMessage
}
const session = (parts, counter, over = {}) => ({
  pickle: {initial_ratchet: {inner: [...Buffer.concat(parts)], counter}, signing_key: signer},
  room_id: ROOM, sender_data: {SenderUnverified: {user_id: BOB}}, ...over,
})
const seed = [0, 1, 2, 3].map(part => new Uint8Array(32).fill(part + 1))
const event = {type: 'm.room.message', room_id: ROOM, content: {msgtype: 'm.text', body: 'See you at 7 ✨'}}
const wrapped = message => ({roomId: ROOM, sender: BOB, content: {algorithm: 'm.megolm.v1.aes-sha2', session_id: signer, ciphertext: base64(message)}})

fuzz('reads any message from the first it has the key for', 12, fc.asyncProperty(
  fc.oneof(fc.nat(600), fc.constantFrom(255, 256, 65_535, 65_536, 2 ** 24 - 1, 2 ** 31 - 2)), fc.nat(520), async (counter, further) => {
    let parts = seed
    for (let index = counter + 1; index <= counter + further; index++) parts = await advance(parts, index)
    const message = await encrypt(parts, counter + further, event)
    expect(await reader(session(seed, counter))(wrapped(message))).toEqual({type: event.type, content: event.content})
  }))

const read = async ({over, counter = 0, sent = event, change = message => message, as = {}, say} = {}) =>
  reader(session(seed, counter, over))({...wrapped(change(await encrypt(seed, 0, sent))), ...as}, say)

it('has nothing to say without the key', async () => {
  expect(await reader(null)(wrapped(await encrypt(seed, 0, event)))).toBeUndefined()
})

const DOUBTS = [
  ['its key is another person’s, such as a bridge’s', 'not theirs', {as: {sender: '@mallory:x'}}],
  ['nobody says who sent it', 'nobody knows', {as: {sender: undefined}, over: {sender_data: {UnknownDevice: {legacy_session: false}}}}],
  ['its key came from the backup', 'nobody knows', {over: {sender_data: {UnknownDevice: {legacy_session: false}}}}],
  ['its sender’s device isn’t confirmed', 'not signed', {over: {sender_data: {DeviceInfo: {device_keys: {user_id: BOB}}}}}],
  ['its sender’s identity changed', 'changed', {over: {sender_data: {VerificationViolation: {user_id: BOB}}}}],
]
it.each(DOUBTS)('shows the text if %s, unless the person wants only what’s certain', async (_, doubt, how) => {
  expect(await read(how)).toEqual({type: event.type, content: event.content})
  const say = vi.fn()
  expect(await read({...how, as: {...how.as, onlyCertain: true}, say})).toBeNull()
  expect(say.mock.calls).toEqual([['not sure', undefined, doubt]])
})

it('shows the text of what’s certain either way', async () => {
  expect(await read({as: {onlyCertain: true}})).toEqual({type: event.type, content: event.content})
})

it.each([
  ['its key belongs to another room', {over: {room_id: '!other:x'}}],
  ['it was written for another room', {sent: {...event, room_id: '!other:x'}}],
])('keeps the text back if %s, whatever the person wants', async (_, how) => {
  for (const onlyCertain of [true, false, undefined]) {
    const say = vi.fn()
    expect(await read({...how, as: {onlyCertain}, say})).toBeNull()
    expect(say.mock.calls).toEqual([['error', 'AnotherRoom']])
  }
})

it('takes a key under another one’s id for none, so that the right one is fetched', async () => {
  const other = base64(crypto.getRandomValues(new Uint8Array(32)))
  const say = vi.fn()
  const falseOne = session(seed, 0, {pickle: {...session(seed, 0).pickle, signing_key: other}})
  expect(await reader(falseOne)(wrapped(await encrypt(seed, 0, event)), say)).toBeUndefined()
  expect(say.mock.calls).toEqual([['no key']])
})

it('refuses a key whose ratchet isn’t the message’s', async () => {
  const wrong = session([9, 9, 9, 9].map(byte => new Uint8Array(32).fill(byte)), 0)
  await expect(reader(wrong)(wrapped(await encrypt(seed, 0, event)))).rejects.toThrow('Wrong key')
})

it('says why there’s no text, and nothing from the message', async () => {
  const why = async (how, given) => {
    const say = vi.fn()
    const {over, counter = 0, sent = event, as} = how
    await reader(given === undefined ? session(seed, counter, over) : given)({...wrapped(await encrypt(seed, 0, sent)), ...as}, say).catch(({name}) => say('error', name))
    return say.mock.calls
  }
  expect(await why({})).toEqual([])
  expect(await why({}, null)).toEqual([['no key']])
  expect(await why({sent: {...event, room_id: '!other:x'}})).toEqual([['error', 'AnotherRoom']])
  expect(await why({as: {content: {algorithm: 'm.olm'}}})).toEqual([['error', 'AnotherEncryption']])
  expect(await why({counter: 1})).toEqual([['error', 'KeyFromLaterOn']])
})

it.each([
  ['a changed byte', message => message.with(20, message[20] ^ 1)],
  ['a changed signature', message => message.with(-1, message.at(-1) ^ 1)],
  ['a message cut short', message => message.slice(0, 40)],
  ['nothing', () => new Uint8Array()],
])('refuses %s', async (_, change) => {
  await expect(read({change: message => change(new Uint8Array(message))})).rejects.toThrow()
})

it('refuses a message whose number is too high, instead of counting up to it for hours', async () => {
  await expect(reader(session(seed, 0))(wrapped(await encrypt(seed, 2 ** 48, event)))).rejects.toThrow('Not a Megolm')
})

it('refuses a message from before its key', async () => {
  await expect(read({counter: 1})).rejects.toThrow('later message')
})

it('holds up nobody who signs out while it reads, and brings no keys back, not even an empty place for them', async () => {
  const [name, store] = ['achat-account-a1::matrix-sdk-crypto', /const SESSIONS = '(.+?)'/.exec(readFileSync('public/sw/decrypt.js', 'utf8'))[1]]
  const device = new IDBFactory()
  const done = request => new Promise((resolve, reject) => Object.assign(request, {onsuccess: () => resolve(request.result), onerror: () => reject(request.error)}))
  const self = {}
  new Function('self', 'indexedDB', readFileSync('public/sw/decrypt.js', 'utf8'))(self, device)
  const message = wrapped(await encrypt(seed, 0, event))
  for (let round = 0; round < 20; round++) {
    const making = device.open(name)
    making.onupgradeneeded = () => making.result.createObjectStore(store).put({pickled_session: base64(JSON.stringify(session(seed, 0)))}, `${ROOM}\u001D${signer}`)
    ;(await done(making)).close()
    expect((await self.decryptMessage(message)).content.body).toBe('See you at 7 ✨')
    const reading = Promise.allSettled([1, 2, 3].map(() => self.decryptMessage(message)))
    for (let turns = 0; turns < round; turns++) await new Promise(resolve => setImmediate(resolve)) // at another step each time
    await done(device.deleteDatabase(name))
    await reading
    expect(await device.databases()).toEqual([])
  }
})

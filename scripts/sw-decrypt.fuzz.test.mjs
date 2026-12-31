// @vitest-environment node
// public/sw/decrypt.js against messages made here, the slow way the specification describes. That it
// can read the engine's real keys is for the browser scenario `notifications`.
import {readFileSync} from 'node:fs'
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
const reader = (session, stores = {}) => {
  const request = result => {
    const made = {result}
    queueMicrotask(() => made.onsuccess())
    return made
  }
  const row = session && {pickled_session: base64(JSON.stringify(session))}
  const store = {get: key => request(key === `${ROOM}\u001Dsession` ? row : undefined)}
  const another = name => ({get: key => request(stores[name]?.[key]), getAllKeys: ({from, to}) => request(Object.keys(stores[name] ?? {}).filter(key => key >= from && key <= to))})
  const indexedDB = {databases: async () => [{name: 'achat::matrix-sdk-crypto-meta'}, {name: 'achat::matrix-sdk-crypto'}],
    open: name => request({name, close() {}, transaction: (_, mode) => {
      expect(mode).toBe('readonly')
      return {objectStore: name => (name === 'inbound_group_sessions3' ? store : another(name))}
    }})}
  const self = {}
  for (const file of ['bridged', 'decrypt']) new Function('self', 'indexedDB', 'IDBKeyRange', readFileSync(`public/sw/${file}.js`, 'utf8'))(self, indexedDB, {bound: (from, to) => ({from, to})})
  return self.decryptMessage
}
const session = (parts, counter, over = {}) => ({
  pickle: {initial_ratchet: {inner: [...Buffer.concat(parts)], counter}, signing_key: signer},
  room_id: ROOM, sender_data: {SenderUnverified: {user_id: BOB}}, ...over,
})
const seed = [0, 1, 2, 3].map(part => new Uint8Array(32).fill(part + 1))
const event = {type: 'm.room.message', room_id: ROOM, content: {msgtype: 'm.text', body: 'See you at 7 ✨'}}
const wrapped = message => ({roomId: ROOM, sender: BOB, content: {algorithm: 'm.megolm.v1.aes-sha2', session_id: 'session', ciphertext: base64(message)}})

fuzz('reads any message from the first it has the key for', 12, fc.asyncProperty(
  fc.oneof(fc.nat(600), fc.constantFrom(255, 256, 65_535, 65_536, 2 ** 24 - 1, 2 ** 31 - 2)), fc.nat(520), async (counter, further) => {
    let parts = seed
    for (let index = counter + 1; index <= counter + further; index++) parts = await advance(parts, index)
    const message = await encrypt(parts, counter + further, event)
    expect(await reader(session(seed, counter))(wrapped(message))).toEqual({type: event.type, content: event.content})
  }))

const read = async ({over, counter = 0, sent = event, change = message => message, as = {}} = {}) =>
  reader(session(seed, counter, over))({...wrapped(change(await encrypt(seed, 0, sent))), ...as})

it('has nothing to say without the key', async () => {
  expect(await reader(null)(wrapped(await encrypt(seed, 0, event)))).toBeUndefined()
})

it.each([
  ['its key is another person’s', {as: {sender: '@mallory:x'}}],
  ['nobody says who sent it', {as: {sender: undefined}, over: {sender_data: {UnknownDevice: {legacy_session: false}}}}],
  ['its key came from the backup', {over: {sender_data: {UnknownDevice: {legacy_session: false}}}}],
  ['its sender’s device isn’t confirmed', {over: {sender_data: {DeviceInfo: {device_keys: {user_id: BOB}}}}}],
  ['its sender’s identity changed', {over: {sender_data: {VerificationViolation: {user_id: BOB}}}}],
  ['its key belongs to another room', {over: {room_id: '!other:x'}}],
  ['it was written for another room', {sent: {...event, room_id: '!other:x'}}],
])('keeps the text back if %s', async (_, how) => {
  expect(await read()).toEqual({type: event.type, content: event.content})
  expect(await read(how)).toBeNull()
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
  expect(await why({as: {sender: '@mallory:y'}})).toEqual([['not sure', undefined, 'not theirs']])
  expect(await why({as: {sender: '@mallory:x'}}), 'as from a bridge that isn’t confirmed').toEqual([['not sure', undefined, 'same server']])
  expect(await why({over: {sender_data: {UnknownDevice: {}}}})).toEqual([['not sure', undefined, 'nobody knows']])
  expect(await why({over: {sender_data: {DeviceInfo: {}}}})).toEqual([['not sure', undefined, 'not signed']])
  expect(await why({over: {sender_data: {VerificationViolation: {user_id: BOB}}}})).toEqual([['not sure', undefined, 'changed']])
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

const [BOT, FAY, KEY, OTHER_KEY] = ['@bot:bridge.x', '@fay:bridge.x', 'the bot’s key', 'another key']
const stored = value => base64(JSON.stringify(value))
const identity = key => stored({Other: {master_key: {keys: {[`ed25519:${key}`]: key}}}})
/** A message that somebody elsewhere wrote, which the bot has encrypted. */
const bridged = () => ({
  as: {sender: FAY, person: FAY, bridge: {bot: BOT, key: KEY, isOfTwo: true}},
  over: {sender_data: {SenderUnverified: {user_id: BOT, master_key: KEY}}},
  stores: {identities: {[BOT]: identity(KEY)}, devices: {[`${BOT}\u001DBOTS`]: 'x'}, tracked_users: {[FAY]: false}},
})
const readBridged = async ({as, over, stores, sent}, say) => reader(session(seed, 0, over), stores)({...wrapped(await encrypt(seed, 0, sent ?? event)), ...as}, say)
/** Each takes one condition away. */
const BREAKS = {
  'nobody has confirmed the bot': one => { delete one.as.bridge },
  'the key is another account’s of that server': one => { one.over.sender_data.SenderUnverified.user_id = '@max:bridge.x' },
  'another bot is confirmed': one => { one.as.bridge.bot = '@bot2:bridge.x' },
  'the sender is on another server': one => { one.as.sender = one.as.person = '@fay:x' },
  'the sender’s server only ends like the bot’s': one => { one.as.sender = one.as.person = '@fay:my.bridge.x' },
  'the bot has another identity now': one => { one.stores.identities[BOT] = identity(OTHER_KEY) },
  'the bot had another identity when the key came': one => { one.over.sender_data.SenderUnverified.master_key = OTHER_KEY },
  'the bot’s identity isn’t known here': one => { delete one.stores.identities[BOT] },
  'nobody has confirmed the bot’s key': one => { delete one.as.bridge.key },
  'the bot’s device isn’t signed': one => { one.over.sender_data = {DeviceInfo: {device_keys: {user_id: BOT}}} },
  'the bot’s identity changed since it was verified': one => { one.over.sender_data = {VerificationViolation: {user_id: BOT, master_key: KEY}} },
  'the bot’s key came from the backup': one => { one.over.sender_data = {UnknownDevice: {}} },
  'the sender has an identity': one => { one.stores.identities[FAY] = identity(OTHER_KEY) },
  'the sender has a device': one => { one.stores.devices[`${FAY}\u001DFAYS`] = 'x' },
  'the server wasn’t asked for the sender’s keys': one => { delete one.stores.tracked_users[FAY] },
  'the sender’s keys may have changed': one => { one.stores.tracked_users[FAY] = true },
  'the sender isn’t the friend in a chat of two': one => { one.as.person = '@max:bridge.x' },
  'nobody knows who the friend is': one => { one.as.person = null },
  'nobody knows whether it’s a chat of two': one => {
    delete one.as.bridge.isOfTwo
    one.as.person = null
  },
  'the key is for another room': one => { one.over.room_id = '!other:x' },
  'it was written for another room': one => { one.sent = {...event, room_id: '!other:x'} },
}

it('shows what somebody elsewhere wrote, with the key of one’s own bridge, in a chat of two and in a group', async () => {
  expect(await readBridged(bridged())).toEqual({type: event.type, content: event.content})
  const inGroup = bridged()
  Object.assign(inGroup.as, {person: null, bridge: {...inGroup.as.bridge, isOfTwo: false}})
  expect(await readBridged(inGroup)).toEqual({type: event.type, content: event.content})
})

it.each(Object.entries(BREAKS))('keeps the text of a bridged chat back if %s', async (_, takeAway) => {
  const one = bridged()
  takeAway(one)
  const say = vi.fn()
  expect(await readBridged(one, say)).toBeNull()
  expect(JSON.stringify(say.mock.calls), 'only the reason').not.toMatch(/bridge\.x|See you|the bot’s key/)
})

fuzz('shows no text with a bridge’s key if any of the conditions doesn’t hold, whatever else is wrong', 40, fc.asyncProperty(fc.uniqueArray(fc.constantFrom(...Object.keys(BREAKS)), {minLength: 1}), async names => {
  const one = bridged()
  for (const name of names) {
    try {
      BREAKS[name](one)
    } catch {
      // What it would change, another one has taken away.
    }
  }
  expect(await readBridged(one)).toBeNull()
}))

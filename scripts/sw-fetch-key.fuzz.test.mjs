// @vitest-environment node
// public/sw/fetchKey.js against messages between devices made here, the way the Olm specification describes. That it can read what other
// apps send, and the engine's real store, is for the browser scenarios `key-fetching*`.
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {describe, expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

const {subtle} = crypto
const [ROOM, ME, BOB, MY_DEVICE, BOBS_DEVICE] = ['!room:x', '@me:x', '@bob:x', 'MINE', 'BOBS']
const base64 = data => Buffer.from(data).toString('base64').replaceAll('=', '')
const packed = value => base64(JSON.stringify(value))
const hmac = async (key, data) => new Uint8Array(await subtle.sign('HMAC', await subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), Uint8Array.from(data)))
const hkdf = async (secret, salt, info, length) => new Uint8Array(await subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info: Buffer.from(info)}, await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), length * 8))
const random = length => crypto.getRandomValues(new Uint8Array(length))
const varint = value => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))]
const pair = async (kind, uses) => {
  const {publicKey, privateKey} = await subtle.generateKey(kind, true, uses)
  return {open: new Uint8Array(await subtle.exportKey('raw', publicKey)), secret: new Uint8Array(await subtle.exportKey('pkcs8', privateKey)).slice(-32), privateKey}
}
const signedBy = async ({privateKey}, value) => base64(await subtle.sign('Ed25519', privateKey, typeof value === 'string' ? Buffer.from(value) : value))

const olm = async (chainKey, index, ratchet, plain, isFirst) => {
  let key = chainKey
  for (let i = 0; i < index; i++) key = await hmac(key, [2])
  const keys = await hkdf(await hmac(key, [1]), new Uint8Array(32), 'OLM_KEYS', 80)
  const text = new Uint8Array(await subtle.encrypt({name: 'AES-CBC', iv: keys.slice(64)}, await subtle.importKey('raw', keys.slice(0, 32), 'AES-CBC', false, ['encrypt']), Buffer.from(JSON.stringify(plain))))
  const start = [3, 0x0A, 32, ...ratchet, 0x10, ...varint(index), 0x22, ...varint(text.length), ...text]
  const message = [...start, ...(await hmac(keys.slice(32, 64), start)).slice(0, 8)]
  return isFirst ? {type: 0, body: base64([3, 0x0A, 32, ...random(32), 0x12, 32, ...random(32), 0x1A, 32, ...random(32), 0x22, ...varint(message.length), ...message])} : {type: 1, body: base64(message)}
}
const roomKey = async (over = {}) => {
  const signer = await pair('Ed25519', ['sign', 'verify'])
  const [ratchet, counter] = [random(128), 3]
  const start = [2, 0, 0, 0, counter, ...ratchet, ...signer.open]
  const signature = Buffer.from(await signedBy(over.signer ?? signer, Uint8Array.from(start)), 'base64')
  return {id: base64(signer.open), ratchet, counter, sessionKey: base64([...start, ...signature])}
}

/** Instead of ten seconds. */
const REST_MS = 300
/** A phone with a session with Bob's device, and what waits for it on the server. */
const phone = async ({isNewChain, stored = 0, index = 0, isFirst = false, plain = {}, content = {}, key = {}, before = [], identity = {}, verified, decoys = 0, device = {}, position = '17', account = {}} = {}) => {
  const [mine, theirs, sealing, signing, master, myKey] = [await pair('X25519', ['deriveBits']), await pair('X25519', ['deriveBits']), await pair('Ed25519', ['sign', 'verify']), await pair('Ed25519', ['sign', 'verify']), base64(random(32)), base64(random(32))]
  const curve = base64(random(32))
  const root = random(32)
  const shared = new Uint8Array(await subtle.deriveBits({name: 'X25519', public: await subtle.importKey('raw', mine.open, 'X25519', false, [])}, theirs.privateKey, 256))
  const chain = isNewChain ? (await hkdf(shared, root, 'OLM_RATCHET', 64)).slice(32) : random(32)
  let at = chain
  for (let i = 0; i < stored; i++) at = await hmac(at, [2])
  const session = {pickle: {
    sending_ratchet: {type: 'active', active_ratchet: {root_key: [...root], ratchet_key: [...mine.secret]}},
    receiving_chains: {inner: isNewChain ? [] : [{ratchet_key: [...theirs.open], hkdf_ratchet: {key: [...at], index: stored}, skipped_message_keys: {inner: []}}]},
  }}
  const wanted = await roomKey(key)
  const about = {algorithms: [], device_id: BOBS_DEVICE, keys: {[`curve25519:${BOBS_DEVICE}`]: curve, [`ed25519:${BOBS_DEVICE}`]: base64(sealing.open)}, user_id: BOB, ...device}
  const signature = await signedBy(signing, JSON.stringify(Object.fromEntries(Object.entries(about).sort(([a], [b]) => (a < b ? -1 : 1)))))
  const told = {type: 'm.room_key', sender: BOB, recipient: ME, recipient_keys: {ed25519: myKey}, keys: {ed25519: base64(sealing.open)}, content: {room_id: ROOM, session_id: wanted.id, session_key: wanted.sessionKey, algorithm: 'm.megolm.v1.aes-sha2'}, ...plain}
  const event = {type: 'm.room.encrypted', sender: BOB, content: {algorithm: 'm.olm.v1.curve25519-aes-sha2', sender_key: curve, ciphertext: {mine: await olm(chain, index, theirs.open, told, isFirst)}, ...content}}
  // What the person here verified, and whether that still holds.
  const vouching = await pair('Ed25519', ['sign', 'verify'])
  const masterKey = {user_id: BOB, usage: ['master'], keys: {'ed25519:m': master}}
  const vouched = verified?.by === 'nobody' ? undefined : await signedBy(vouching, JSON.stringify(Object.fromEntries(Object.entries(masterKey).sort(([a], [b]) => (a < b ? -1 : 1)))))
  const stores = {
    core: {next_batch_token: position && packed(position), account: packed({user_id: ME, device_id: MY_DEVICE, ...account})},
    devices: {[`${ME}\u001D${MY_DEVICE}`]: packed({device_keys: {keys: {[`ed25519:${MY_DEVICE}`]: myKey}}}), [`${BOB}\u001D${BOBS_DEVICE}`]: packed({deleted: false, device_keys: {...about, signatures: {[BOB]: {'ed25519:s': signature}}, unsigned: {name: 'x'}}})},
    identities: {
      ...(identity.none ? {} : {[BOB]: packed({Other: {previously_verified: !!verified, master_key: {...masterKey, signatures: {[ME]: {'ed25519:u': vouched}}}, self_signing_key: {user_id: BOB, keys: {'ed25519:s': identity.signer ?? base64(signing.open)}}}})}),
      [ME]: packed({Own: {verified: verified?.me ?? 'NeverVerified', user_signing_key: {user_id: ME, keys: {'ed25519:u': base64(vouching.open)}}}}),
    },
    session: {
      ...Object.fromEntries(Array.from({length: decoys}, (_, i) => [`${curve}\u001Da${i}`, packed({pickle: {...session.pickle, receiving_chains: {inner: [{ratchet_key: [...theirs.open], hkdf_ratchet: {key: [...random(32)], index: 0}, skipped_message_keys: {inner: []}}]}}})])),
      [`${curve}\u001Done`]: packed(session),
    },
  }
  const request = result => {
    const made = {result}
    queueMicrotask(() => made.onsuccess())
    return made
  }
  const inRange = ({from, to}, name) => name >= from && name <= to
  const objectStore = name => ({
    get: id => request(stores[name]?.[id]), getAllKeys: range => request(Object.keys(stores[name] ?? {}).filter(id => inRange(range, id))), getAll: range => request(Object.entries(stores[name]).filter(([id]) => inRange(range, id)).map(([, value]) => value)),
  })
  const modes = []
  const indexedDB = {databases: async () => [{name: 'store::matrix-sdk-crypto'}], open: name => request({name, close() {}, transaction: (_, mode) => {
    modes.push(mode)
    return {objectStore}
  }})}
  const asked = []
  const server = {failures: 0, isOn: () => Response.json({on: true})}
  const fetch = async (url, {body, cache} = {}) => {
    if (url === '/sw/fetching.json') return cache === 'no-store' ? server.isOn() : Response.json({on: true}) // what a cache may still have
    asked.push(JSON.parse(body))
    if (server.failures-- > 0) throw new TypeError('Failed to fetch')
    return Response.json({extensions: {to_device: {events: [...before.map(one => (typeof one === 'function' ? one({curve, ratchet: theirs.open}) : one)), event]}}})
  }
  const self = {borrowLogin: vi.fn(async () => ({homeserver: 'https://x', token: 't', store: 'store', userId: ME, deviceId: MY_DEVICE}))}
  const IDBKeyRange = {bound: (from, to) => ({from, to})}
  new Function('self', 'IDBKeyRange', readFileSync('public/sw/bridged.js', 'utf8'))(self, IDBKeyRange)
  new Function('self', 'indexedDB', 'IDBKeyRange', 'fetch', readFileSync('public/sw/fetchKey.js', 'utf8').replace('REST_MS = 10_000', `REST_MS = ${REST_MS}`))(self, indexedDB, IDBKeyRange, fetch)
  return {wanted, asked, modes, server, stores, master, borrowLogin: self.borrowLogin, read: (over = {}) => self.fetchKey({roomId: ROOM, sessionId: wanted.id, sender: BOB, ...over})}
}

/** Looks like one of Bob's, and nobody can read it. */
const forged = index => ({curve, ratchet}) => ({type: 'm.room.encrypted', sender: BOB, content: {algorithm: 'm.olm.v1.curve25519-aes-sha2', sender_key: curve,
  ciphertext: {mine: {type: 1, body: base64([3, 0x0A, 32, ...ratchet, 0x10, ...varint(index), 0x22, 16, ...random(16), ...random(8)])}}}})

const position = fc.record({isNewChain: fc.boolean(), stored: fc.nat(40), further: fc.nat(60), isFirst: fc.boolean()}).map(({stored, further, isNewChain, isFirst}) =>
  ({isNewChain, isFirst, stored: isNewChain ? 0 : stored, index: (isNewChain ? 0 : stored) + further}))

it.each([
  ['it says so', () => Response.json({on: false})], ['it says anything else', () => Response.json({on: 'true'})], ['it’s no JSON', () => new Response('<p>')],
  ['it isn’t there', () => new Response('{"on": true}', {status: 404})], ['there’s no connection', () => { throw new TypeError('Failed to fetch') }],
])('asks the homeserver nothing while it’s switched off for everybody: %s', async (_, isOn) => {
  const {read, asked, server} = await phone({isNewChain: true})
  server.isOn = isOn
  expect(await read()).toMatchObject({session: undefined, isRenewed: false})
  expect(asked).toEqual([])
})

it('asks nothing more from when it’s switched off, also where it was on before', async () => {
  const {read, asked, server} = await phone({isNewChain: true})
  expect((await read()).why).toBeUndefined()
  server.isOn = () => Response.json({on: false})
  const answered = Date.now()
  while (Date.now() === answered) await new Promise(setImmediate) // or the last answer counts as one to this
  expect((await read({sessionId: 'another key'})).why).toBe('switched off')
  expect(asked).toHaveLength(1)
})

it('tells a key that isn’t there from one that only achat itself could open', async () => {
  const {read, asked} = await phone({isNewChain: true})
  expect((await read({sessionId: 'another key'})).why).toBe('not there')
  const {read: readClosed, asked: askedClosed} = await phone({isNewChain: true, before: [forged(3)]})
  expect((await readClosed({sessionId: 'another key'})).why).toBe('only achat')
  expect((await readClosed()).why, 'what else is there doesn’t matter').toBeUndefined()
  expect((await readClosed({sender: '@carol:x'})).why, 'nor what others sent').toBe('not there')
  // The last answer can't say what has come since, whatever was in it.
  const answered = Date.now()
  while (Date.now() === answered) await new Promise(setImmediate)
  const before = askedClosed.length
  await readClosed({sessionId: 'yet another key'})
  expect([asked.length, askedClosed.length - before]).toEqual([1, 1])
})

it('says whether it may go on beside an open achat, and only if it was told so', async () => {
  for (const besideEngine of [true, false, undefined]) {
    const {read, borrowLogin} = await phone({isNewChain: true})
    await read({besideEngine})
    expect(borrowLogin).toHaveBeenCalledExactlyOnceWith({besideEngine})
  }
})

const junk = fc.oneof(
  fc.constant(null), fc.constant('x'), fc.constant({}), fc.constant({type: 'm.room.encrypted', sender: BOB}), fc.record({type: fc.constant('m.dummy'), sender: fc.string(), content: fc.object()}),
  fc.record({type: fc.constant('m.room.encrypted'), sender: fc.constant(BOB), content: fc.record({algorithm: fc.constant('m.olm.v1.curve25519-aes-sha2'), sender_key: fc.oneof(fc.string(), fc.nat(), fc.constant(null)),
    ciphertext: fc.oneof(fc.object(), fc.constant(null), fc.record({mine: fc.record({type: fc.nat(3), body: fc.oneof(fc.string(), fc.nat(), fc.base64String())})}))})}))

fuzz('finds the key wherever the sender is in their chain, whatever else waits', 15, fc.asyncProperty(position, fc.array(fc.oneof(junk, fc.nat(100).map(forged)), {maxLength: 5}), fc.nat(2), async (where, before, decoys) => {
  const {read, wanted, asked, modes} = await phone({...where, before, decoys})
  const {session, why} = await read()
  expect(why).toBeUndefined()
  expect([...session.pickle.initial_ratchet.inner]).toEqual([...wanted.ratchet])
  expect(session.pickle.initial_ratchet.counter).toBe(wanted.counter)
  expect(asked[0].extensions.to_device).toMatchObject({since: '17'})
  expect(new Set(modes)).toEqual(new Set(['readonly']))
}))

it.each([
  ['it was made out to somebody else', {plain: {recipient: '@else:x'}}, 'not sure'],
  ['it was made out to another device', {plain: {recipient_keys: {ed25519: 'other'}}}, 'not sure'],
  ['somebody else says inside that they sent it', {plain: {sender: '@else:x'}}, 'not sure'],
  ['it names another key for signing', {plain: {keys: {ed25519: 'other'}}}, 'not sure'],
  ['its sender’s identity hasn’t signed the device', {identity: {signer: base64(random(32))}}, 'not sure'],
  ['nobody knows its sender’s identity', {identity: {none: true}}, 'not sure'],
  ['the engine doesn’t know the device any more', {device: {device_id: 'OTHER'}}, 'not sure'],
  ['its sender was verified here, and that doesn’t hold any more', {verified: {me: 'Verified', by: 'nobody'}}, 'not sure'],
  ['its sender was verified here with an identity that this person has given up', {verified: {me: 'VerificationViolation'}}, 'not sure'],
  ['nobody can read it', {index: 3000}, 'only achat'],
])('gives no key if %s', async (_, how, why) => {
  expect(await (await phone(how)).read()).toMatchObject({session: undefined, why})
})

it('gives no key whose name or signature is wrong', async () => {
  const other = await roomKey()
  const {read, wanted} = await phone()
  expect((await read()).why).toBeUndefined()
  const renamed = await phone({plain: {content: {room_id: ROOM, session_id: wanted.id, session_key: other.sessionKey}}})
  expect((await renamed.read({sessionId: wanted.id})).why).toBe('not sure')
  const forged = await phone({key: {signer: await pair('Ed25519', ['sign', 'verify'])}})
  expect((await forged.read()).why).toBe('not sure')
})

it('doesn’t ask with a position that isn’t surely this login’s, because the server deletes what’s before it', async () => {
  for (const how of [{account: {user_id: '@else:x'}}, {account: {device_id: 'OTHER'}}, {position: ''}]) {
    const {read, asked} = await phone(how)
    expect((await read()).why).toBe('not these keys')
    expect(asked).toEqual([])
  }
})

it('takes a key from somebody who is still verified', async () => {
  expect((await (await phone({verified: {me: 'Verified'}})).read()).why).toBeUndefined()
})

it('gives up on somebody who has sent too much that takes long', async () => {
  const {read} = await phone({before: Array.from({length: 99}, () => forged(1999))})
  expect((await read()).why).toBe('too slow')
})

describe('several messages', () => {
  it('asks once for all with the same key, and needs no connection for the later ones', async () => {
    const {read, asked, server} = await phone()
    for (let i = 0; i < 3; i++) {
      expect((await read()).session).toBeDefined()
      server.failures = 9
    }
    expect(asked).toHaveLength(1)
  })

  it('asks again for another key, and once the engine has gone on or its keys are gone', async () => {
    const {read, asked, stores} = await phone()
    await read()
    const at = Date.now()
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(at)) // what’s asked for in the same millisecond has it all
    expect((await read({sessionId: 'another'})).why).toBe('not there')
    expect(asked).toHaveLength(2)
    stores.core.next_batch_token = packed('18')
    await read()
    expect(asked.at(-1).extensions.to_device.since).toBe('18')
    expect(asked).toHaveLength(3)
    stores.core.account = packed({user_id: ME, device_id: 'ANOTHER'})
    expect(await read()).toMatchObject({session: undefined, why: 'not these keys'})
  })

  it('tries again after a failure, where there’s time for that, and everything that came meanwhile has its key then', async () => {
    const {read, asked, server} = await phone()
    server.failures = 1
    const from = Date.now()
    const all = await Promise.all([read({canWait: true}), read({canWait: true}), read({canWait: true})])
    expect(all.map(({why}) => why)).toEqual([undefined, undefined, undefined])
    expect(Date.now() - from).toBeGreaterThanOrEqual(REST_MS - 5)
    expect(asked).toHaveLength(2)
  })

  it('doesn’t wait for that otherwise, nor ask at once again', async () => {
    const {read, asked, server} = await phone()
    server.failures = 1
    expect((await read()).why).toBe('no connection')
    expect((await read()).why).toBe('no connection')
    expect(asked).toHaveLength(1)
  })
})

describe('with the key of one’s own bridge', () => {
  // Bob's account is the bot here.
  const FAY = '@fay:x'
  const bridgedPhone = async (given = {}) => {
    const there = await phone({isNewChain: true, ...given})
    there.stores.tracked_users = {[FAY]: false}
    const bridge = {bot: BOB, key: there.master, isOfTwo: true}
    return {...there, ask: (over = {}) => there.read({sender: FAY, person: FAY, bridge, ...over}), bridge}
  }

  it('finds the key that the bot has sent for somebody elsewhere', async () => {
    const {ask, wanted} = await bridgedPhone()
    const {session, why} = await ask()
    expect(why).toBeUndefined()
    expect([...session.pickle.initial_ratchet.inner]).toEqual([...wanted.ratchet])
  })

  it('passes over the keys of others, and of a bot that nobody has confirmed', async () => {
    const {ask, bridge} = await bridgedPhone()
    expect((await ask({bridge: undefined})).why).toBe('not there')
    expect((await ask({bridge: {...bridge, bot: '@bot2:x'}})).why).toBe('not there')
  })

  it.each([
    ['its identity isn’t the confirmed one', {}, ({bridge}) => ({bridge: {...bridge, key: 'another'}})],
    ['its identity hasn’t signed the device', {identity: {signer: base64(random(32))}}, () => ({})],
    ['the message is from another server', {}, () => ({sender: '@fay:y', person: '@fay:y'})],
    ['the message isn’t from the friend', {}, () => ({person: '@max:x'})],
    ['the sender has keys of their own', {}, ({stores}) => { stores.devices[`${FAY}\u001DFAYS`] = packed({}) }],
    ['nobody has asked for the sender’s keys', {}, ({stores}) => { stores.tracked_users = {} }],
  ])('isn’t sure of the bot’s key if %s', async (_, given, change) => {
    const there = await bridgedPhone(given)
    const {session, why} = await there.ask(change(there) ?? {})
    expect([session, why]).toEqual([undefined, 'not sure'])
  })
})

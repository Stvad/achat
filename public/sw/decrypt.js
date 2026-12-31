// Reads one encrypted message for a notification, with a key that the engine has already stored on
// this device, or a message that the engine has kept. It only reads: the engine's databases are never created, changed, or kept from being
// deleted. A key that came while achat was closed isn't there yet, because only the engine fetches keys.
//
// Both databases belong to matrix-sdk-indexeddb: the keys (crypto_store) and the messages (event_cache_store). The encryption is Megolm
// (https://gitlab.matrix.org/matrix-org/olm/-/blob/master/docs/megolm.md).
{
  const SESSIONS = 'inbound_group_sessions3'
  const [MAC, SIGNATURE] = [8, 64]

  const bytes = base64 => Uint8Array.from(atob(base64.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
  const asJson = data => JSON.parse(new TextDecoder().decode(data))
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  /** Only the name of an error is noted (public/sw/texts.js): the browser's own texts can quote what they're about. */
  const named = (name, message) => Object.assign(new Error(message), {name})

  const openExisting = async name => {
    const request = indexedDB.open(name)
    // It was deleted since it was listed. Without this, an empty one would take its place.
    request.onupgradeneeded = () => request.transaction.abort()
    return answer(request)
  }

  /** The first that `read` finds in the engine's databases of this kind. One that can't be read doesn't hide what's in another. */
  const findIn = async (kind, store, read) => {
    const names = (await indexedDB.databases()).map(({name}) => name).filter(name => name.startsWith('achat') && name.endsWith(`::${kind}`))
    let failure = null
    for (const name of names) {
      let database
      try {
        database = await openExisting(name)
        const found = await read(database.transaction(store, 'readonly').objectStore(store))
        if (found) return found
      } catch (error) {
        failure = error
      } finally {
        database?.close() // until then, signing out can't delete it
      }
    }
    if (failure) throw failure
  }
  const findSession = (roomId, sessionId) => findIn('matrix-sdk-crypto', SESSIONS, async store => {
    const row = await answer(store.get(`${roomId}\u001D${sessionId}`))
    return row && asJson(bytes(row.pickled_session))
  })

  const hmac = async (key, data) =>
    new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), data))

  /** The ratchet at a message's `index`. Its four parts turn like the digits of a counter in base 256. */
  const turnTo = async ({inner, counter}, index) => {
    if (!(index < 2 ** 32)) throw new Error('Not a Megolm message') // it would take forever
    if (index < counter) throw named('KeyFromLaterOn', 'This device has the key only from a later message on')
    const parts = [0, 1, 2, 3].map(part => Uint8Array.from(inner).slice(part * 32, part * 32 + 32))
    for (let part = 0; part < 4; part++) {
      const size = 256 ** (3 - part)
      const steps = Math.floor(index / size) - Math.floor(counter / size)
      if (!steps) continue
      for (let step = 1; step < steps; step++) parts[part] = await hmac(parts[part], new Uint8Array([part]))
      const last = parts[part]
      for (let lower = part; lower < 4; lower++) parts[lower] = await hmac(last, new Uint8Array([lower]))
      counter = Math.floor(index / size) * size
    }
    return new Uint8Array(parts.flatMap(part => [...part]))
  }

  /** `index` and `ciphertext` from the message's protocol buffer. */
  const readFields = data => {
    let at = 0
    const number = () => {
      for (let value = 0, unit = 1; ; unit *= 128) {
        if (at >= data.length) throw new Error('The message ends too early')
        const byte = data[at++]
        value += (byte & 127) * unit
        if (byte < 128) return value
      }
    }
    const found = {}
    while (at < data.length) {
      const tag = number()
      const value = number()
      if (tag === 8) found.index = value
      else if (tag === 18) found.ciphertext = data.slice(at, at += value)
      else throw new Error('Not a Megolm message')
    }
    return found
  }

  const signerOf = ({pickle: {signing_key: key}}) => (typeof key === 'string' ? bytes(key) : Uint8Array.from(key))
  const isSame = (one, other) => one.length === other.length && one.every((byte, i) => byte === other[i])

  const open = async (session, message) => {
    if (message[0] !== 3) throw new Error('Not a Megolm message')
    const signed = message.slice(0, -SIGNATURE)
    const key = await crypto.subtle.importKey('raw', signerOf(session), 'Ed25519', false, ['verify'])
    if (!await crypto.subtle.verify('Ed25519', key, message.slice(-SIGNATURE), signed)) throw named('WrongSignature', 'Wrong signature')

    const {index, ciphertext} = readFields(signed.slice(1, -MAC))
    const secret = await crypto.subtle.importKey('raw', await turnTo(session.pickle.initial_ratchet, index), 'HKDF', false, ['deriveBits'])
    const keys = new Uint8Array(await crypto.subtle.deriveBits(
      {name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('MEGOLM_KEYS')}, secret, 80 * 8)) // for AES, for the MAC, and an IV
    // The signature covers this as well, but it alone says that the ratchet belongs to the message.
    if (!isSame((await hmac(keys.slice(32, 64), signed.slice(0, -MAC))).slice(0, MAC), signed.slice(-MAC))) throw named('WrongKey', 'Wrong key')
    const aes = await crypto.subtle.importKey('raw', keys.slice(0, 32), 'AES-CBC', false, ['decrypt'])
    return asJson(await crypto.subtle.decrypt({name: 'AES-CBC', iv: keys.slice(64)}, aes, ciphertext))
  }

  /** Why it isn't certain that the key is the sender's. Undefined if it is: then achat would show this message without a warning. The
   *  engine knows whose a key is only if it came straight from that person's device, not from the backup. */
  const doubtAbout = ({sender_data}, sender) => {
    if (sender_data?.VerificationViolation) return 'changed'
    if (sender_data?.DeviceInfo) return 'not signed'
    const {user_id: owner} = sender_data?.SenderVerified ?? sender_data?.SenderUnverified ?? {}
    if (owner === undefined) return 'nobody knows'
    if (owner !== sender) return 'not theirs'
  }

  /** Undefined if its key isn't here, and null if it's here but the text can't be shown: with `onlyCertain`, which a person can choose, also if
   *  the key may be somebody else's, such as that of a bridge, whose bot encrypts for others. Who wrote a message, only the homeserver says then
   *  (docs/decisions/0025-fetching-keys-while-closed.md). Rejects if anything is wrong with it. `say` hears
   *  why there's none, for public/sw/texts.js: never anything from the message itself. */
  self.decryptMessage = async ({roomId, sender, onlyCertain = false, content: {algorithm, session_id: sessionId, ciphertext}}, say = () => {}) => {
    const refuse = (...why) => {
      say(...why)
      return null
    }
    if (algorithm !== 'm.megolm.v1.aes-sha2') return refuse('error', 'AnotherEncryption')
    const session = await findSession(roomId, sessionId)
    // A session's id is the key that signs it. Compared here, because everything depends on it.
    if (!session || !isSame(signerOf(session), bytes(sessionId))) return void say('no key')
    if (session.room_id !== roomId) return refuse('error', 'AnotherRoom')
    const doubt = onlyCertain && doubtAbout(session, sender)
    if (doubt) return refuse('not sure', undefined, doubt)
    return await self.openMessage(session, {roomId, ciphertext}) ?? refuse('error', 'AnotherRoom')
  }
  /** With a session for this room. Undefined if it was written for another room. */
  self.openMessage = async (session, {roomId, ciphertext}) => {
    const {type, content, room_id} = await open(session, bytes(ciphertext))
    return room_id === roomId ? {type, content} : undefined
  }
  /** What was sent, and whether it was encrypted. The event is undefined if the engine couldn't read it. By what the engine
   *  found out about its key: anything else, also what's new there, isn't sure. */
  const sentIn = row => {
    const {Decrypted, PlainText} = asJson(bytes(row.content)).content.kind
    const state = Decrypted?.encryption_info?.verification_state
    return {event: (Decrypted ?? PlainText)?.event, wasEncrypted: !!Decrypted, isSure: !Decrypted || state === 'Verified' || state?.Unverified === 'UnverifiedIdentity'}
  }
  const isDeleted = ({content, unsigned}) => !!unsigned?.redacted_because || !content || !Object.keys(content).length
  const keptAt = async (store, {roomId, eventId}) => {
    const row = await answer(store.index('events_room').get([roomId, eventId]))
    return row ? sentIn(row) : {}
  }
  /** Whether the engine has heard that this message was deleted. */
  self.wasDeleted = async place => !!place.roomId && await findIn('event_cache', 'events', async store => {
    const {event} = await keptAt(store, place)
    return !!event && isDeleted(event)
  }) === true
  /** A message of `sender`'s as it reads now, if the engine has kept it. Without content if it was deleted. `mayBePlain` in a room that isn't encrypted. */
  self.keptMessage = ({roomId, eventId, sender, mayBePlain}) => findIn('event_cache', 'events', async store => {
    const {event, wasEncrypted, isSure} = await keptAt(store, {roomId, eventId})
    if (!sender || event?.sender !== sender) return undefined
    if (isDeleted(event)) return {type: event.type, content: {}} // its edits can still be there
    if (!isSure || !(wasEncrypted || mayBePlain)) return undefined
    // As the engine has it, an encrypted message can't be changed by one that isn't, which a homeserver could make up.
    const edits = (await answer(store.index('events_relation').getAll([roomId, eventId, 'm.replace']))).map(sentIn)
      .filter(edit => edit.isSure && edit.event?.sender === sender && edit.event.type === event.type && edit.wasEncrypted === wasEncrypted && edit.event.content?.['m.new_content'])
      .map(edit => edit.event).toSorted((a, b) => a.origin_server_ts - b.origin_server_ts)
    return {type: event.type, content: edits.at(-1)?.content['m.new_content'] ?? event.content}
  })
}

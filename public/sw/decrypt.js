// Reads one encrypted message for a notification, with a key that the engine has already stored on
// this device, or a message that the engine has kept. It only reads: the engine's databases are never created, changed, or kept from being
// deleted. A key that came while achat was closed isn't there yet, because only the engine fetches keys.
//
// The messages belong to matrix-sdk-indexeddb too (event_cache_store). The database with the keys belongs to matrix-sdk-indexeddb (crypto_store/mod.rs), the encryption is Megolm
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

  const openExisting = async name => {
    const request = indexedDB.open(name)
    // It was deleted since it was listed. Without this, an empty one would take its place.
    request.onupgradeneeded = () => request.transaction.abort()
    return answer(request)
  }

  /** The first that `read` finds in the engine's databases of this kind. */
  const findIn = async (kind, store, read) => {
    const names = (await indexedDB.databases()).map(({name}) => name).filter(name => name.startsWith('achat') && name.endsWith(`::${kind}`))
    for (const name of names) {
      const database = await openExisting(name)
      try {
        const found = await read(database.transaction(store, 'readonly').objectStore(store))
        if (found) return found
      } finally {
        database.close() // until then, signing out can't delete it
      }
    }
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
    if (index < counter) throw new Error('This device has the key only from a later message on')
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

  const open = async (session, message) => {
    if (message[0] !== 3) throw new Error('Not a Megolm message')
    const {initial_ratchet: ratchet, signing_key: signer} = session.pickle
    // The signature covers the MAC too, so checking that as well would show nothing more.
    const signed = message.slice(0, -SIGNATURE)
    const key = await crypto.subtle.importKey('raw', typeof signer === 'string' ? bytes(signer) : Uint8Array.from(signer), 'Ed25519', false, ['verify'])
    if (!await crypto.subtle.verify('Ed25519', key, message.slice(-SIGNATURE), signed)) throw new Error('Wrong signature')

    const {index, ciphertext} = readFields(signed.slice(1, -MAC))
    const secret = await crypto.subtle.importKey('raw', await turnTo(ratchet, index), 'HKDF', false, ['deriveBits'])
    const keys = new Uint8Array(await crypto.subtle.deriveBits(
      {name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('MEGOLM_KEYS')}, secret, 80 * 8)) // for AES, for the MAC, and an IV
    const aes = await crypto.subtle.importKey('raw', keys.slice(0, 32), 'AES-CBC', false, ['decrypt'])
    return asJson(await crypto.subtle.decrypt({name: 'AES-CBC', iv: keys.slice(64)}, aes, ciphertext))
  }

  /** Whether achat would show this message without a warning, which a notification has no place for. The
   *  engine knows whose a key is only if it came straight from that person's device, not from the backup. */
  const isSure = ({room_id, sender_data}, roomId, sender) => {
    const {user_id} = sender_data?.SenderVerified ?? sender_data?.SenderUnverified ?? {}
    return room_id === roomId && user_id !== undefined && user_id === sender
  }

  /** Undefined if its key isn't here, and null if it's here but the text can't be shown. Rejects if anything is wrong with it. */
  self.decryptMessage = async ({roomId, sender, content: {algorithm, session_id: sessionId, ciphertext}}) => {
    if (algorithm !== 'm.megolm.v1.aes-sha2') return null
    const session = await findSession(roomId, sessionId)
    if (!session) return undefined
    if (!isSure(session, roomId, sender)) return null
    const {type, content, room_id} = await open(session, bytes(ciphertext))
    return room_id === roomId ? {type, content} : null
  }
  /** What was sent, or undefined if the engine couldn't read it. */
  const eventOf = row => {
    const {Decrypted, PlainText} = asJson(bytes(row.content)).content.kind
    return (Decrypted ?? PlainText)?.event
  }
  /** A message of `sender`'s as it reads now, if the engine has kept it. */
  self.keptMessage = ({roomId, eventId, sender}) => findIn('event_cache', 'events', async store => {
    const row = await answer(store.index('events_room').get([roomId, eventId]))
    const event = row && eventOf(row)
    if (event?.sender !== sender) return undefined
    const edits = (await answer(store.index('events_relation').getAll([roomId, eventId, 'm.replace']))).map(eventOf).filter(edit => edit?.sender === sender && edit.content?.['m.new_content'])
    const last = edits.reduce((last, edit) => (last?.origin_server_ts > edit.origin_server_ts ? last : edit), undefined)
    return {type: event.type, content: last ? last.content['m.new_content'] : event.content}
  })
}

// A trial for issue #24, not part of achat: reads the key of a new message while achat is closed. Loaded after public/sw/decrypt.js.
//
// The homeserver deletes key messages only up to the position it's asked from. So this asks from the position that the engine has
// stored, gets what the engine will get later, and decrypts it in memory. It writes nothing to the engine's databases.
{
  const [MAC, SKIP_AT_MOST] = [8, 2000]
  const [UNVERIFIED, VERIFIED] = [4, 5] // `SenderDataType` in matrix-sdk-crypto: the engine knows whose device it is

  const text = new TextEncoder()
  const bytes = base64 => Uint8Array.from(atob(base64.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
  const base64 = data => btoa(String.fromCharCode(...data)).replaceAll('=', '')
  const asJson = data => JSON.parse(new TextDecoder().decode(data))
  const unpacked = value => asJson(bytes(value))
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const isSame = (one, other) => one.length === other.length && one.every((byte, i) => byte === other[i])

  const hmac = async (key, data) =>
    new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), data))
  const hkdf = async (secret, salt, info, length) =>
    new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(info)}, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), length * 8))
  const PRIVATE = [0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x6e, 4, 0x22, 4, 0x20] // what PKCS #8 puts before the 32 bytes
  const agree = async (mine, theirs) => new Uint8Array(await crypto.subtle.deriveBits(
    {name: 'X25519', public: await crypto.subtle.importKey('raw', theirs, 'X25519', false, [])},
    await crypto.subtle.importKey('pkcs8', Uint8Array.from([...PRIVATE, ...mine]), 'X25519', false, ['deriveBits']), 256))

  /** The parts of a protocol buffer that has only numbers and byte strings. */
  const fieldsOf = data => {
    let at = 0
    const number = () => {
      for (let value = 0, unit = 1; ; unit *= 128) {
        if (at >= data.length) throw new Error('It ends too early')
        value += (data[at] & 127) * unit
        if (data[at++] < 128) return value
      }
    }
    const found = {}
    while (at < data.length) {
      const [tag, value] = [number(), number()]
      found[tag >> 3] = tag & 7 ? data.slice(at, at += value) : value
    }
    return found
  }

  /** What the message's own key is, from what the engine has stored of this session. Undefined if it isn't for this one. */
  const messageKey = async ({sending_ratchet: sending, receiving_chains: {inner: chains}}, ratchet, index) => {
    const chain = chains.find(({ratchet_key}) => isSame(ratchet_key, ratchet))
    let [key, at] = chain ? [Uint8Array.from(chain.hkdf_ratchet.key), chain.hkdf_ratchet.index] : []
    if (chain && index < at) return Uint8Array.from(chain.skipped_message_keys.inner.find(skipped => skipped.index === index)?.key ?? [])
    if (!chain) {
      if (sending.type !== 'active') return undefined
      const {root_key: root, ratchet_key: mine} = sending.active_ratchet
      ;[key, at] = [(await hkdf(await agree(mine, ratchet), Uint8Array.from(root), 'OLM_RATCHET', 64)).slice(32), 0]
    }
    if (index - at > SKIP_AT_MOST) return undefined
    for (; at < index; at++) key = await hmac(key, new Uint8Array([2]))
    return hmac(key, new Uint8Array([1]))
  }

  /** One message from device to device, with one of the sessions with that device. Undefined if none fits, as with the first of a new one. */
  const decrypt = async ({type, body}, sessions) => {
    const outer = bytes(body)
    const message = type === 0 ? fieldsOf(outer.slice(1))[4] : outer
    const signed = message.slice(0, -MAC)
    const {1: ratchet, 2: index, 4: ciphertext} = fieldsOf(signed.slice(1))
    for (const session of sessions) {
      const secret = await messageKey(session.pickle, ratchet, index)
      if (!secret?.length) continue
      const keys = await hkdf(secret, new Uint8Array(32), 'OLM_KEYS', 80) // for AES, for the MAC, and an IV
      if (!isSame((await hmac(keys.slice(32, 64), signed)).slice(0, MAC), message.slice(-MAC))) continue
      const aes = await crypto.subtle.importKey('raw', keys.slice(0, 32), 'AES-CBC', false, ['decrypt'])
      return asJson(await crypto.subtle.decrypt({name: 'AES-CBC', iv: keys.slice(64)}, aes, ciphertext))
    }
  }

  const withKeys = async (store, read) => {
    const name = `${store}::matrix-sdk-crypto`
    if (!(await indexedDB.databases()).some(one => one.name === name)) throw new Error('No keys here')
    const opening = indexedDB.open(name)
    opening.onupgradeneeded = () => opening.transaction.abort()
    const database = await answer(opening)
    database.onversionchange = () => database.close() // signing out deletes it, and a new engine may change it
    try {
      return await read(where => database.transaction(where, 'readonly').objectStore(where))
    } finally {
      database.close()
    }
  }

  /** As it's signed: keys in order, without spaces. */
  const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
    : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value)

  /** Whether this device is `sender`'s, for all that the engine knows now: their identity of today has signed it, and the engine has
   *  come to that itself before, for some key that came from it. Otherwise achat would show a warning, or not the text. */
  const isTheirs = async (keysIn, sender, {sender_device: named, keys: {ed25519}, sender_device_keys: about}, curve25519) => {
    const deviceId = named ?? about?.device_id
    const [identity, devices] = await Promise.all([answer(keysIn('identities').get(sender)), answer(keysIn('devices').getAll(IDBKeyRange.bound(`${sender}\u001D`, `${sender}\u001E`)))])
    const {master_key: master, self_signing_key: signing} = Object.values(identity ? unpacked(identity) : {})[0] ?? {}
    const device = devices.map(unpacked).find(({device_keys: {device_id: id, keys}, deleted}) => !deleted && (deviceId ?? id) === id && keys[`curve25519:${id}`] === curve25519)?.device_keys
    if (!master || !signing || !device || device.user_id !== sender || device.keys[`ed25519:${device.device_id}`] !== ed25519) return false
    const [[keyId, key]] = Object.entries(signing.keys)
    const {signatures, ...signed} = device
    delete signed.unsigned
    const signature = signatures?.[sender]?.[keyId]
    if (!signature || !await crypto.subtle.verify('Ed25519', await crypto.subtle.importKey('raw', bytes(key), 'Ed25519', false, ['verify']), bytes(signature), text.encode(canonical(signed)))) return false
    const index = keysIn('inbound_group_sessions3').index('inbound_group_session_sender_key_sender_data_type_idx')
    for (const known of [VERIFIED, UNVERIFIED]) {
      const row = await answer(index.get(IDBKeyRange.bound([curve25519, known], [curve25519, known, []]))) // the third part is any session's id
      const {SenderVerified, SenderUnverified} = row ? unpacked(row.pickled_session).sender_data : {}
      const {user_id: owner, master_key: by} = SenderVerified ?? SenderUnverified ?? {}
      if (owner === sender && Object.values(master.keys)[0] === by) return true
    }
    return false
  }

  /** Version, index, ratchet, public key, signature. In the shape in which the engine stores it. */
  const megolmSession = async sessionKey => {
    const data = bytes(sessionKey)
    if (data[0] !== 2 || data.length !== 229) throw new Error('Not a room key')
    const signer = data.slice(133, 165)
    const key = await crypto.subtle.importKey('raw', signer, 'Ed25519', false, ['verify'])
    if (!await crypto.subtle.verify('Ed25519', key, data.slice(165), data.slice(0, 165))) throw new Error('Wrong signature')
    return {id: base64(signer), pickle: {signing_key: signer, initial_ratchet: {inner: data.slice(5, 133), counter: new DataView(data.buffer).getUint32(1)}}}
  }

  /** Finds the key of a room's message among what waits on the server, with what `borrowLogin` gives. `{session}`, or `{why}` there's none. */
  self.peekKey = async ({homeserver, token, store, userId, deviceId, roomId, sessionId, sender, times = {}}) => {
    const started = performance.now()
    const mine = await withKeys(store, async keysIn => {
      const [since, account, device] = await Promise.all([answer(keysIn('core').get('next_batch_token')), answer(keysIn('core').get('account')), answer(keysIn('devices').get(`${userId}\u001D${deviceId}`))])
      const {user_id, device_id} = account ? unpacked(account) : {}
      return since && device && user_id === userId && device_id === deviceId ? {since: unpacked(since), ed25519: unpacked(device).device_keys.keys[`ed25519:${deviceId}`]} : null
    })
    // Never with another login's position: the server deletes everything before it.
    if (!mine) return {why: 'not this login’s keys'}
    times.read = performance.now() - started
    const response = await fetch(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0&set_presence=offline`, {
      method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, signal: AbortSignal.timeout(10_000),
      // Always from the engine's own position: a later one would delete what the engine hasn't had yet.
      body: JSON.stringify({conn_id: 'achat-peek', extensions: {to_device: {enabled: true, limit: 100, since: mine.since}}}),
    })
    if (!response.ok) return {why: `status ${response.status}`}
    const {events = []} = (await response.json()).extensions?.to_device ?? {}
    times.asked = performance.now() - started
    // Opened anew, so that nothing waits for the server while it's open.
    return withKeys(store, async keysIn => {
      for (const {type, sender: from, content} of events) {
        if (type !== 'm.room.encrypted' || from !== sender || content?.algorithm !== 'm.olm.v1.curve25519-aes-sha2') continue
        const message = Object.values(content.ciphertext ?? {})[0]
        if (!message) continue
        const device = content.sender_key
        const sessions = (await answer(keysIn('session').getAll(IDBKeyRange.bound(`${device}\u001D`, `${device}\u001E`)))).map(unpacked)
        const told = await decrypt(message, sessions).catch(() => undefined)
        if (told?.type !== 'm.room_key' || told.content?.room_id !== roomId || told.content.session_id !== sessionId) continue
        if (told.sender !== from || told.recipient !== userId || told.recipient_keys?.ed25519 !== mine.ed25519) return {why: 'not meant for this device'}
        if (!await isTheirs(keysIn, sender, told, device)) return {why: 'unknown device'}
        const session = await megolmSession(told.content.session_key)
        if (session.id !== sessionId) return {why: 'another key'}
        times.found = performance.now() - started
        return {session, waiting: events.length}
      }
      // The next hundred could only be asked for from a later position, which would delete these.
      return {why: events.length < 100 ? 'not there' : 'too many wait', waiting: events.length}
    })
  }
}

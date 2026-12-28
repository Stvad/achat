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

  const withKeys = async read => {
    const {name} = (await indexedDB.databases()).find(({name}) => name.startsWith('achat') && name.endsWith('::matrix-sdk-crypto')) ?? {}
    if (!name) throw new Error('No keys here')
    const opening = indexedDB.open(name)
    opening.onupgradeneeded = () => opening.transaction.abort()
    const database = await answer(opening)
    try {
      return await read(store => database.transaction(store, 'readonly').objectStore(store))
    } finally {
      database.close()
    }
  }

  /** Whose device this is, if the engine has found out before: some key that came from it says so. */
  const ownerOf = async (keysIn, device) => {
    const index = keysIn('inbound_group_sessions3').index('inbound_group_session_sender_key_sender_data_type_idx')
    for (const known of [VERIFIED, UNVERIFIED]) {
      const row = await answer(index.get(IDBKeyRange.bound([device, known], [device, known, []]))) // the third part is any session's id
      const {SenderVerified, SenderUnverified} = row ? unpacked(row.pickled_session).sender_data : {}
      const owner = (SenderVerified ?? SenderUnverified)?.user_id
      if (owner) return owner
    }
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

  /** Finds the key of a room's message among what waits on the server. `{session}`, or `{why}` there's none. */
  self.peekKey = async ({homeserver, token, roomId, sessionId, sender, times = {}}) => withKeys(async keysIn => {
    const started = performance.now()
    const [since, account] = await Promise.all([answer(keysIn('core').get('next_batch_token')), answer(keysIn('core').get('account'))])
    if (!since) return {why: 'no position'} // without one it would be from the beginning, which is harmless but may be a lot
    const me = unpacked(account)
    const signedAs = unpacked(await answer(keysIn('devices').get(`${me.user_id}\u001D${me.device_id}`))).device_keys.keys[`ed25519:${me.device_id}`]
    times.read = performance.now() - started
    const response = await fetch(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0&set_presence=offline`, {
      method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, signal: AbortSignal.timeout(10_000),
      // Always from the engine's own position: a later one would delete what the engine hasn't had yet.
      body: JSON.stringify({conn_id: 'achat-peek', extensions: {to_device: {enabled: true, limit: 100, since: unpacked(since)}}}),
    })
    if (!response.ok) return {why: `status ${response.status}`}
    const {events = []} = (await response.json()).extensions?.to_device ?? {}
    times.asked = performance.now() - started
    for (const {type, sender: from, content} of events) {
      if (type !== 'm.room.encrypted' || from !== sender || content?.algorithm !== 'm.olm.v1.curve25519-aes-sha2') continue
      const mine = Object.values(content.ciphertext ?? {})[0]
      if (!mine) continue
      const device = content.sender_key
      const sessions = (await answer(keysIn('session').getAll(IDBKeyRange.bound(`${device}\u001D`, `${device}\u001E`)))).map(unpacked)
      const told = await decrypt(mine, sessions).catch(() => undefined)
      if (told?.type !== 'm.room_key' || told.content?.room_id !== roomId || told.content.session_id !== sessionId) continue
      if (told.sender !== from || told.recipient !== me.user_id || told.recipient_keys?.ed25519 !== signedAs) return {why: 'not meant for this device'}
      if (await ownerOf(keysIn, device) !== sender) return {why: 'unknown device'}
      const session = await megolmSession(told.content.session_key)
      if (session.id !== sessionId) return {why: 'another key'}
      times.found = performance.now() - started
      return {session, waiting: events.length}
    }
    // The next hundred could only be asked for from a later position, which would delete these.
    return {why: events.length < 100 ? 'not there' : 'too many wait', waiting: events.length}
  })
}

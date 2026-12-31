// Gets the key of a message that came while achat was closed or asleep (docs/decisions/0025-fetching-keys-while-closed.md).
//
// Keys come in messages from device to device, which wait on the homeserver. It deletes them only up to the position that it's asked from.
// So this asks from the position that the engine has stored, and gets what the engine will get later. It decrypts them in memory, and
// writes nothing to the engine's databases: the engine still has to go through all of them itself.
//
// The encryption between devices is Olm (https://gitlab.matrix.org/matrix-org/olm/-/blob/master/docs/olm.md). While achat is closed it
// sends nothing, so another device begins at most one new chain, and each message can be read from what's stored.
{
  const [MAC, SKIP_AT_MOST] = [8, 2000]
  /** For all messages of the sender in one search, and for those of each other device. Anybody could have sent any number that take long, and others wait. */
  const STEPS_AT_MOST = 10_000
  /** For all that others than the sender have sent, in one search. */
  const OTHERS_MS = 5000
  /** What it costs to try one session, whatever comes of it. */
  const SESSION_STEPS = 5
  const PAGE = 100 // Synapse gives no more
  /** For one message, with all that comes before it. Chrome ends a push after 90 seconds. */
  const WITHIN_MS = 25_000

  /** After a failure of the server or the connection, for how long nobody tries again, unless the server says longer. */
  const REST_MS = 10_000
  /** What a last try needs, with renewing the login (WITHIN_MS in login.js). */
  const TAKES_MS = 8000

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
  const messageKey = async ({sending_ratchet: sending, receiving_chains: {inner: chains}}, ratchet, index, budget) => {
    const chain = chains.find(({ratchet_key}) => isSame(ratchet_key, ratchet))
    let [key, at] = chain ? [Uint8Array.from(chain.hkdf_ratchet.key), chain.hkdf_ratchet.index] : []
    if (chain && index < at) return Uint8Array.from(chain.skipped_message_keys.inner.find(skipped => skipped.index === index)?.key ?? [])
    if (!chain) {
      if (sending.type !== 'active') return undefined
      const {root_key: root, ratchet_key: mine} = sending.active_ratchet
      ;[key, at] = [(await hkdf(await agree(mine, ratchet), Uint8Array.from(root), 'OLM_RATCHET', 64)).slice(32), 0]
    }
    if (index - at > SKIP_AT_MOST) return undefined
    if (!((budget.steps -= index - at) >= 0)) throw new Error('Too much to do')
    for (; at < index; at++) key = await hmac(key, new Uint8Array([2]))
    return hmac(key, new Uint8Array([1]))
  }

  /** One message from device to device, with one of the sessions with that device. Undefined if none fits, as with the first of a new one. */
  const decrypt = async ({type, body}, sessions, budget) => {
    const outer = bytes(body)
    const message = type === 0 ? fieldsOf(outer.slice(1))[4] : outer
    const signed = message.slice(0, -MAC)
    const {1: ratchet, 2: index, 4: ciphertext} = fieldsOf(signed.slice(1))
    if (!Number.isSafeInteger(index) || ratchet?.length !== 32 || !ciphertext?.length) return undefined
    for (const session of sessions) {
      if (!((budget.steps -= SESSION_STEPS) >= 0)) throw new Error('Too much to do')
      const secret = await messageKey(session.pickle, ratchet, index, budget)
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

  /** Whether this key has signed `value`. */
  const isSignedBy = async ({user_id: by, keys}, value) => {
    const {signatures, ...signed} = value
    delete signed.unsigned
    const [[name, key]] = Object.entries(keys)
    const signature = signatures?.[by]?.[name]
    return !!signature && crypto.subtle.verify('Ed25519', await crypto.subtle.importKey('raw', bytes(key), 'Ed25519', false, ['verify']), bytes(signature), text.encode(canonical(signed)))
  }

  /** Whether a key from this device is surely `sender`'s. That's the engine's own rule for a new key, by what it has
   *  stored (`from_cross_signed_device` in matrix-sdk-crypto's sender_data.rs): the sender's identity has signed the device. If the person
   *  here verified the sender once, that must still hold, too. */
  const isTheirs = async (keysIn, sender, me, {sender_device: named, keys: ofSender, sender_device_keys: about}, curve25519) => {
    const deviceId = named ?? about?.device_id
    const [[theirs, mine], devices] = await Promise.all([
      Promise.all([sender, me].map(async id => {
        const row = await answer(keysIn('identities').get(id))
        return row ? unpacked(row) : {}
      })),
      answer(keysIn('devices').getAll(IDBKeyRange.bound(`${sender}\u001D`, `${sender}\u001E`))),
    ])
    const identity = theirs.Other
    const device = devices.map(unpacked).find(({device_keys: {device_id: id, keys}, deleted}) => !deleted && (deviceId ?? id) === id && keys[`curve25519:${id}`] === curve25519)?.device_keys
    if (!identity || !device || device.user_id !== sender || device.keys[`ed25519:${device.device_id}`] !== ofSender?.ed25519) return false
    if (!await isSignedBy(identity.self_signing_key, device)) return false
    return !identity.previously_verified || (mine.Own?.verified === 'Verified' && isSignedBy(mine.Own.user_signing_key, identity.master_key))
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

  /** From where to ask, and what the messages have to be made out to. Undefined if the keys here aren't those of this login. */
  const placeOf = ({store, userId, deviceId}) => withKeys(store, async keysIn => {
    const [since, account, device] = await Promise.all([answer(keysIn('core').get('next_batch_token')), answer(keysIn('core').get('account')), answer(keysIn('devices').get(`${userId}\u001D${deviceId}`))])
    const {user_id, device_id} = account ? unpacked(account) : {}
    return since && device && user_id === userId && device_id === deviceId ? {since: unpacked(since), ed25519: unpacked(device).device_keys.keys[`ed25519:${deviceId}`]} : undefined
  })

  const refuse = why => ({why})
  /** Looks for the key among `events`. Gives a session as the engine stores it, or `why` there's none. With `onlyCertain` only one that's
   *  surely the sender's. Otherwise anybody's: a session's id is the key that signs it, so nobody can give out another one under it. */
  const findKey = (signal, {store, userId, ed25519, events}, {roomId, sessionId, sender, onlyCertain = false}) => withKeys(store, async keysIn => {
    /** Something that no session here opens, such as the first over a new one: that takes achat's own one-time keys. */
    let isClosed = false
    /** Undefined if it isn't in there. */
    const lookIn = async ({sender: from, content: {sender_key: device, ciphertext}}, budget) => {
      const message = Object.values(ciphertext ?? {})[0] // the server gives each device only its own
      if (typeof device !== 'string' || !message) return undefined
      signal.throwIfAborted()
      const sessions = (await answer(keysIn('session').getAll(IDBKeyRange.bound(`${device}\u001D`, `${device}\u001E`)))).map(unpacked)
      const told = await decrypt(message, sessions, budget).catch(() => undefined) // whatever somebody sent can't hide the one after it
      if (!(budget.steps >= 0)) return refuse('too slow')
      isClosed ||= !told
      if (told?.type !== 'm.room_key' || told.content?.room_id !== roomId || told.content.session_id !== sessionId) return undefined
      const isMeant = told.sender === from && told.recipient === userId && told.recipient_keys?.ed25519 === ed25519
      const session = isMeant && (!onlyCertain || await isTheirs(keysIn, sender, userId, told, device)) ? await megolmSession(told.content.session_key).catch(() => undefined) : undefined
      return session?.id === sessionId ? {session} : onlyCertain ? refuse('not sure') : undefined
    }
    const all = events.filter(({type, content}) => type === 'm.room.encrypted' && content?.algorithm === 'm.olm.v1.curve25519-aes-sha2')
    const own = {steps: STEPS_AT_MOST}
    for (const event of all.filter(({sender: from}) => from === sender)) {
      const found = await lookIn(event, own)
      if (found) return found
    }
    // Anybody can send any number that take long, and name any device in them, also another's. So each share is that of who sent it, which the
    // homeserver says, and nobody can hide what others have sent. There can be many of them, so there's a limit for all together.
    const [shares, ends] = [new Map(), Date.now() + OTHERS_MS]
    for (const event of onlyCertain ? [] : all.filter(({sender: from}) => from !== sender)) {
      if (Date.now() >= ends) break
      if (!shares.has(event.sender)) shares.set(event.sender, {steps: STEPS_AT_MOST})
      const found = await lookIn(event, shares.get(event.sender))
      if (found?.session) return found
    }
    // The next ones could only be asked for from a later position, which would delete these.
    return refuse(events.length >= PAGE ? 'too many' : isClosed ? 'only achat' : 'not there')
  })

  const ask = async (signal, {homeserver, token}, since) => {
    const response = await fetch(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0&set_presence=offline`, {
      method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, signal,
      // Always from the engine's own position: a later one would delete what the engine hasn't had yet.
      body: JSON.stringify({conn_id: 'achat-keys', extensions: {to_device: {enabled: true, limit: PAGE, since}}}),
    })
    if (!response.ok) {
      const {errcode, retry_after_ms: rest} = await response.json().catch(() => null) ?? {}
      return {status: response.status === 401 && errcode !== 'M_UNKNOWN_TOKEN' ? 403 : response.status, restMs: Number(rest) || 0} // only that is about the login
    }
    const {events} = (await response.json()).extensions?.to_device ?? {}
    return {events: Array.isArray(events) ? events.filter(event => event && typeof event === 'object') : []}
  }

  /** Whether we still want this on phones, by a file that a deploy can change (docs/decisions/0025-fetching-keys-while-closed.md). If it
   *  can't be read, it's no. */
  const isOn = async signal => {
    const response = await fetch('/sw/fetching.json', {cache: 'no-store', signal})
    return response.ok && (await response.json().catch(() => null))?.on === true
  }

  /** The last answer, and when it was asked for. Several messages often come at once, and later ones mostly have the same key. */
  let last
  const askAnew = async (signal, besideEngine) => {
    const at = Date.now()
    const borrowing = self.borrowLogin({besideEngine})
    borrowing.catch(() => {}) // looked at below, unless it's switched off: the login can take long, or never come
    if (!await isOn(signal)) return refuse('switched off')
    const login = await borrowing
    if (login.why) return login
    /** With this login, which is another one each time. */
    const use = async login => {
      const place = await placeOf(login)
      if (!place) return refuse('not these keys')
      const {events, ...failure} = await ask(signal, login, place.since)
      if (events) last = {at, login, ...place, events}
      return failure
    }
    let [now, isRenewed, answer] = [login, false, await use(login)]
    // A new one can have been ended by a renewal that came late (login.js).
    for (let tries = 0; answer.status === 401 && tries < 2; tries++) {
      now = await self.renewLogin(now)
      if (now.why) return now
      isRenewed ||= !!now.isRenewed
      answer = await use(now)
    }
    const {why, status, restMs} = answer
    return {why: why ?? (status && (status === 401 ? 'not renewed' : 'server')), isRenewed, restMs}
  }

  /** The storage of a browser can hang for ever, and would hold up all that come after. */
  const until = (signal, work) => Promise.race([work, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))])
  const PASSING = ['server', 'not renewed', 'no connection', 'too slow']
  let failure = {why: undefined, until: 0}
  /** With `canWait` it tries again after each rest, as long as there's time for that. */
  const askInTime = async (signal, ends, {canWait, besideEngine}) => {
    for (;;) {
      const restsMs = failure.until - Date.now()
      if (restsMs > 0) {
        if (!canWait || Date.now() + restsMs + TAKES_MS >= ends) return refuse(failure.why)
        await new Promise(resolve => setTimeout(resolve, restsMs))
      }
      const {why, isRenewed, restMs = 0} = await until(signal, askAnew(signal, besideEngine)).catch(error => ({why: error?.name === 'TypeError' ? 'no connection' : reasonOf(error)}))
      if (PASSING.includes(why)) failure = {why, until: Date.now() + Math.max(REST_MS, restMs)}
      if (!canWait || !PASSING.includes(why)) return {why, isRenewed}
    }
  }
  const findInLast = async (signal, wanted) => {
    // Once the engine has gone on it has these keys itself, and after signing out they're nobody's.
    if (last && (await placeOf(last.login).catch(() => undefined))?.since !== last.since) last = undefined
    return last ? findKey(signal, {...last.login, ...last}, wanted) : refuse('not there')
  }
  const find = async ({canWait, besideEngine, ...wanted}, from) => {
    const ends = from + WITHIN_MS
    const signal = AbortSignal.timeout(Math.max(1, ends - Date.now()))
    const known = await until(signal, findInLast(signal, wanted))
    if (!['not there', 'only achat'].includes(known.why) || last?.at >= from) return known
    const {why, isRenewed} = await askInTime(signal, ends, {canWait, besideEngine})
    if (why) return {why, isRenewed}
    return {...await until(signal, findKey(signal, {...last.login, ...last}, wanted)), isRenewed}
  }
  /** How it ended if it didn't: never the browser's own words. */
  const reasonOf = error => ({TimeoutError: 'too slow', AbortError: 'too slow'})[error?.name] ?? error?.name ?? 'error'

  let turn = Promise.resolve()
  /** The key of a message that has just come: `{session}`, or `why` there's none. Also `ms`, how long it took, and whether the login was
   *  renewed. One after the other. With `canWait` it tries again after a failure, and with
   *  `besideEngine` it asks also while achat is open. */
  self.fetchKey = wanted => {
    const from = Date.now()
    const mine = turn.then(() => find(wanted, from)).catch(error => refuse(reasonOf(error))).then(({session, why, isRenewed}) => ({session, why, isRenewed: !!isRenewed, ms: Date.now() - from}))
    turn = mine
    return mine
  }
}

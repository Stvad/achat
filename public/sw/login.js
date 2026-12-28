// Lets the service worker ask the homeserver while achat is closed, and renews the login for that. Being signed out by this must not
// happen, so in any doubt it gives nothing (docs/decisions/0025-fetching-keys-while-closed.md).
//
// A refresh token works once. matrix.org's login server takes a used one again only as long as nobody has used what it gave out for it. So:
// - One at a time: whoever has the lock LOGIN. An engine takes the lock ENGINE first, and then waits for LOGIN before it reads the login
//   (`untilLoginIsFree` in src/engine/soleTab.ts). This takes LOGIN first, and then looks at ENGINE. So one of them sees the other.
// - An engine from an older version doesn't wait, and others stop waiting in the end. So this looks for one again once the new login is
//   saved. If there is one, it may have read the old login and is about to renew that. Then the new one is never used.
// - The new login is saved before it's used. Whoever ends this at any moment leaves one that works.
{
  const [ENGINE, LOGIN] = ['achat-engine', 'achat-login']
  const [DATABASE, STORE, KEY] = ['achat-session', 'session', 'current']
  /** For all of it together. Less than an engine waits. */
  const WITHIN_MS = 8000

  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  /** The browser's storage can hang for ever, and would keep the lock. */
  const until = (signal, work) => Promise.race([work, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))])
  const isEngineThere = async () => (await navigator.locks.query()).held.some(({name}) => name === ENGINE)

  const withLogin = async (signal, use) => {
    if (!(await indexedDB.databases()).some(({name}) => name === DATABASE)) return null
    const opening = indexedDB.open(DATABASE)
    opening.onupgradeneeded = () => opening.transaction.abort() // it was deleted since it was listed
    const database = await answer(opening)
    database.onversionchange = () => database.close()
    try {
      signal.throwIfAborted()
      return await use(database)
    } finally {
      database.close()
    }
  }
  /** As the engine stores it: `PersistedSession` in its session.rs. */
  const read = stored => {
    const all = stored && JSON.parse(new TextDecoder().decode(stored))
    const {session, store_id: store} = all?.accounts.find(({account_id: id}) => id === all.active_account_id) ?? {}
    return {all, session, store, tokens: session?.credentials.user ?? session?.credentials}
  }
  const load = signal => withLogin(signal, async database => read(await answer(database.transaction(STORE).objectStore(STORE).get(KEY))))

  /** Only if what's there is still what was renewed. Resolves to whether it's on disk. */
  const replace = (signal, before, after) => withLogin(signal, database => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite', {durability: 'strict'})
    const giveUp = () => {
      try {
        transaction.abort()
      } catch {
        // It's finished, or about to be.
      }
    }
    signal.addEventListener('abort', giveUp)
    const store = transaction.objectStore(STORE)
    let isMine = false
    store.get(KEY).onsuccess = ({target: {result}}) => {
      const {all, tokens} = read(result)
      if (tokens?.refresh_token !== before) return
      isMine = true
      Object.assign(tokens, after)
      store.put(new TextEncoder().encode(JSON.stringify(all)), KEY)
    }
    transaction.oncomplete = () => {
      signal.removeEventListener('abort', giveUp)
      resolve(isMine)
    }
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up'))
  }))

  const homeserverOf = ({resolved_homeserver: resolved, homeserver}) => (resolved ?? homeserver).replace(/\/+$/, '')
  /** For the refresh token. Unencrypted only to this computer, as in the tests. */
  const isSafe = address => typeof address === 'string' && URL.canParse(address) && (new URL(address).protocol === 'https:' || new URL(address).hostname === 'localhost')
  /** `{fresh}` with the new tokens. Otherwise `isRefused` says whether the server surely won't ever take this one again. */
  const renew = async (signal, {session, tokens}) => {
    const about = await fetch(`${homeserverOf(session)}/_matrix/client/v1/auth_metadata`, {signal})
    const {token_endpoint: endpoint} = about.ok ? await about.json() : {}
    if (!isSafe(endpoint)) return {isRefused: false}
    const response = await fetch(endpoint, {method: 'POST', signal, body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: session.credentials.client_id})})
    const {access_token, refresh_token, error} = await response.json().catch(() => ({}))
    if (response.ok && typeof access_token === 'string' && access_token && typeof refresh_token === 'string' && refresh_token) return {fresh: {access_token, refresh_token}}
    return {isRefused: response.status === 400 && error === 'invalid_grant'}
  }

  const known = ({session, store, tokens: {access_token: token, user_id: userId, device_id: deviceId}}) => ({homeserver: homeserverOf(session), token, store, userId, deviceId})
  const [OPEN, GONE] = [{why: 'achat is open'}, {why: 'signed out'}]

  /** The last renewal here: the new access token, and the tokens before it. */
  let last
  const renewed = async (signal, login) => {
    if (!login.tokens.refresh_token) return {why: 'not renewed'}
    const {fresh, isRefused} = await renew(signal, login)
    if (await isEngineThere()) return OPEN
    const {access_token, refresh_token} = login.tokens
    if (fresh) {
      if (!await replace(signal, refresh_token, fresh)) return {why: 'not renewed'}
      if (await isEngineThere()) return OPEN
      last = {token: fresh.access_token, before: {access_token, refresh_token}}
      return {...known({...login, tokens: {...login.tokens, ...fresh}}), isRenewed: true}
    }
    // A renewal that was given up can reach the server late, and end the tokens it had just given out. Then the ones before them work again,
    // and nothing is lost by putting them back: the server has just said that it won't take these any more.
    if (isRefused && last?.token === access_token) await replace(signal, refresh_token, last.before)
    return {why: 'not renewed'}
  }

  /** `{homeserver, token, store, userId, deviceId}`, or `{why}` there's none. With `refused`, a token that doesn't work any more, it's
   *  renewed. If achat opens meanwhile, it goes by what's on disk, too. */
  self.borrowLogin = ({refused} = {}) => navigator.locks.request(LOGIN, () => {
    const signal = AbortSignal.timeout(WITHIN_MS)
    return until(signal, (async () => {
      if (await isEngineThere()) return OPEN
      const login = await load(signal)
      if (!login?.tokens?.access_token) return GONE
      return login.tokens.access_token === refused ? renewed(signal, login) : known(login)
    })())
  })
}

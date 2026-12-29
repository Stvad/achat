// Lets the service worker ask the homeserver, and renews the login for that while achat is closed. Being signed out by this must not
// happen, so in any doubt it gives nothing (docs/decisions/0025-fetching-keys-while-closed.md).
//
// A refresh token works once. matrix.org's login server takes a used one again only as long as nobody has used what it gave out for it, and
// then ends that. So:
// - One at a time: whoever has the lock LOGIN. An engine takes the lock ENGINE first, and then waits for LOGIN before it reads the login
//   (`untilLoginIsFree` in src/engine/soleTab.ts). This takes LOGIN first, and then looks at ENGINE. So one of them sees the other.
// - An engine from an older version doesn't wait, and others stop waiting in the end. So this looks for one again once the new login is
//   saved. If there is one, it may have read the old login and is about to renew that. Then the new one is never used.
// - The new login is saved before it's used, and used once before LOGIN is given back.
// - A request that was given up, or whose service worker was ended, can reach the server late, and end a newer login. Then the one before
//   works again. So that's kept beside the new one (BEFORE), here and for the engine (src/engine/renewals.ts).
// - Beside an engine, which may be asleep, nothing is renewed or saved. And an access token is used only if that engine has had an answer with
//   it already, which it says with the lock USED (src/engine/usedLogin.ts). Then using it once more changes nothing on the server. Used for
//   the first time, it would end the login before it, and the engine could still have that.
// - An achat from before this can't cope with that, and leaves nothing there. So a login that one of those saved last isn't renewed here.
{
  const [ENGINE, LOGIN, USED] = ['achat-engine', 'achat-login', 'achat-used:']
  const [DATABASE, STORE, KEY, BEFORE] = ['achat-session', 'session', 'current', 'before']
  /** For all of it together. */
  const WITHIN_MS = 8000

  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  /** The browser's storage can hang for ever, and would keep the lock. */
  const until = (signal, work) => Promise.race([work, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))])
  const isEngineThere = async () => (await navigator.locks.query()).held.some(({name}) => name === ENGINE)

  const isUsedByEngine = async token => {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), byte => byte.toString(16).padStart(2, '0')).join('')
    return (await navigator.locks.query()).held.some(({name}) => name === USED + hash)
  }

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
  const load = signal => withLogin(signal, async database => {
    const store = database.transaction(STORE).objectStore(STORE)
    const [now, before] = await Promise.all([answer(store.get(KEY)), answer(store.get(BEFORE))])
    return {...read(now), before}
  })

  /** Only if what's there still has this `refresh` token. Keeps `before` beside it, in case the new one is ended. Resolves to whether
   *  it's on disk. */
  const replace = (signal, refresh, after, before) => withLogin(signal, database => new Promise((resolve, reject) => {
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
      if (tokens?.refresh_token !== refresh) return
      isMine = true
      Object.assign(tokens, after)
      store.put(new TextEncoder().encode(JSON.stringify(all)), KEY)
      if (before) store.put({of: after.refresh_token, ...before}, BEFORE) // or it stays: an engine may have read what this replaces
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
    const response = await fetch(endpoint, {method: 'POST', signal, redirect: 'error', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: session.credentials.client_id})})
    const {access_token, refresh_token, error} = await response.json().catch(() => ({}))
    if (response.ok && typeof access_token === 'string' && access_token && typeof refresh_token === 'string' && refresh_token) return {fresh: {access_token, refresh_token}}
    return {isRefused: response.status === 400 && error === 'invalid_grant'}
  }

  const known = ({session, store, tokens: {access_token: token, user_id: userId, device_id: deviceId}}) => ({homeserver: homeserverOf(session), token, store, userId, deviceId})
  const [OPEN, GONE, NOT, OLD] = [{why: 'achat is open'}, {why: 'signed out'}, {why: 'not renewed'}, {why: 'achat first'}]
  const isEnded = ({status}) => status === 401

  const renewed = async (signal, login, use) => {
    const {access_token, refresh_token} = login.tokens
    if (!refresh_token) return NOT
    if (![login.before?.of, login.before?.refresh_token].includes(refresh_token)) return OLD
    const {fresh, isRefused} = await renew(signal, login)
    if (await isEngineThere()) return OPEN
    if (!fresh) {
      // Nothing is lost by putting back the one before: the server has just said that it won't take this any more.
      const {of, ...before} = login.before ?? {}
      if (isRefused && of === refresh_token) await replace(signal, refresh_token, before)
      return NOT
    }
    if (!await replace(signal, refresh_token, fresh, {access_token, refresh_token})) return NOT
    if (await isEngineThere()) return OPEN
    const next = {...login, tokens: {...login.tokens, ...fresh}}
    const used = await use(known(next), signal)
    if (!isEnded(used)) return {...used, isRenewed: true}
    // Ended already, by one that came late? The server says so for certain when it's asked to renew it.
    const {fresh: another, isRefused: isOver} = await renew(signal, next)
    if (await isEngineThere()) return OPEN
    if (another) await replace(signal, fresh.refresh_token, another, fresh)
    else if (isOver) await replace(signal, fresh.refresh_token, {access_token, refresh_token})
    return NOT
  }

  const alone = (act, besideEngine = false) => navigator.locks.request(LOGIN, () => {
    const signal = AbortSignal.timeout(WITHIN_MS)
    return until(signal, (async () => {
      const isThere = await isEngineThere()
      if (isThere && !besideEngine) return OPEN
      const login = await load(signal)
      if (!login?.tokens?.access_token) return GONE
      return isThere && !await isUsedByEngine(login.tokens.access_token) ? OPEN : act(signal, login)
    })())
  })
  /** `{homeserver, token, store, userId, deviceId}`, or `{why}` there's none. With `besideEngine` also while one is there, if that has used it. */
  self.borrowLogin = ({besideEngine}) => alone(async (_, login) => known(login), besideEngine)
  /** For when the server doesn't take the borrowed `token` any more. Gives what `use` gives with a new login, which is that of its first
   *  request to the homeserver, with its `status`. Or `{why}` there's none. */
  self.renewLogin = (token, use) => alone((signal, login) => (login.tokens.access_token === token ? renewed(signal, login, use) : use(known(login), signal)))
}

// A trial for issue #24, not part of achat: renews the login while achat is closed, so that the service worker can ask the server.
//
// A refresh token works once. So:
// - Only one of us renews: whoever holds the lock LOGIN. An engine takes the lock ENGINE first and then waits for LOGIN before it
//   reads the login. This holds LOGIN first and then looks at ENGINE. So either this sees the engine, or the engine waits.
// - An engine can stop waiting, and one from before doesn't wait at all. So this looks for one again once the new login is saved, and
//   then doesn't use it. An engine that comes later reads the new one.
// - The new login is on disk before it's used. matrix.org's server takes a used refresh token again for as long as nobody has
//   used what it gave out for it. So being ended at any moment leaves one on disk that works.
{
  const [ENGINE, LOGIN] = ['achat-engine', 'achat-login']
  const [DATABASE, STORE, KEY] = ['achat-session', 'session', 'current']
  const WITHIN_MS = 8000

  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const isEngineThere = async () => (await navigator.locks.query()).held.some(({name}) => name === ENGINE)

  const withLogin = async use => {
    if (!(await indexedDB.databases()).some(({name}) => name === DATABASE)) return null
    const opening = indexedDB.open(DATABASE)
    opening.onupgradeneeded = () => opening.transaction.abort()
    const database = await answer(opening)
    database.onversionchange = () => database.close()
    try {
      return await use(database)
    } finally {
      database.close()
    }
  }
  const read = stored => {
    const all = stored && JSON.parse(new TextDecoder().decode(stored))
    const {session, store_id: store} = all?.accounts.find(({account_id: id}) => id === all.active_account_id) ?? {}
    return {all, session, store, tokens: session?.credentials.user ?? session?.credentials}
  }
  const load = () => withLogin(async database => read(await answer(database.transaction(STORE).objectStore(STORE).get(KEY))))

  /** Only if what's there is still what was renewed. Resolves to whether it's on disk. */
  const replace = (before, after) => withLogin(database => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite', {durability: 'strict'})
    const store = transaction.objectStore(STORE)
    let isMine = false
    store.get(KEY).onsuccess = ({target: {result}}) => {
      const {all, tokens} = read(result)
      if (tokens?.refresh_token !== before) return
      isMine = true
      Object.assign(tokens, after)
      store.put(new TextEncoder().encode(JSON.stringify(all)), KEY)
    }
    transaction.oncomplete = () => resolve(isMine)
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up'))
  }))

  /** For the refresh token. Unencrypted only to this computer, as in the tests. */
  const isSafe = address => typeof address === 'string' && URL.canParse(address) && (new URL(address).protocol === 'https:' || new URL(address).hostname === 'localhost')
  const renew = async ({session: {resolved_homeserver: server, homeserver, credentials}, tokens}, signal) => {
    const about = await fetch(`${(server ?? homeserver).replace(/\/+$/, '')}/_matrix/client/v1/auth_metadata`, {signal})
    const {token_endpoint: endpoint} = about.ok ? await about.json() : {}
    if (!isSafe(endpoint)) return null
    const response = await fetch(endpoint, {method: 'POST', signal, body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: credentials.client_id})})
    if (!response.ok) return null // the engine will find out by itself, and says so
    const {access_token, refresh_token} = await response.json()
    return typeof access_token === 'string' && typeof refresh_token === 'string' ? {access_token, refresh_token} : null
  }

  const known = ({session, store, tokens: {access_token: token, user_id: userId, device_id: deviceId}}) =>
    ({homeserver: (session.resolved_homeserver ?? session.homeserver).replace(/\/+$/, ''), token, store, userId, deviceId})
  const OPEN = {why: 'achat is open'}
  /** `{homeserver, token, store, userId, deviceId}`, or `{why}` there's none. With `refused`, a token that no longer works, it's renewed. */
  self.borrowLogin = ({refused} = {}) => navigator.locks.request(LOGIN, async () => {
    if (await isEngineThere()) return OPEN
    const login = await load()
    if (!login?.tokens) return {why: 'signed out'}
    if (login.tokens.access_token !== refused) return known(login)
    if (!login.tokens.refresh_token) return {why: 'can’t be renewed'}
    const fresh = await renew(login, AbortSignal.timeout(WITHIN_MS))
    if (!fresh) return {why: 'refused'}
    if (await isEngineThere()) return OPEN
    if (!await replace(login.tokens.refresh_token, fresh)) return {why: 'changed meanwhile'}
    // One that has read the old login will renew it, too. The server lets it for as long as nobody uses this one.
    if (await isEngineThere()) return {...OPEN, why: 'achat has opened'}
    return known({...login, tokens: {...login.tokens, ...fresh}})
  })
}

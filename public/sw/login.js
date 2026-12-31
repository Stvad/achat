// The one keeper of the login (docs/decisions/0025-fetching-keys-while-closed.md). What's on the device is the login. Whoever needs a newer one,
// the engine (src/engine/renewals.ts) or the service worker, gets it here, and from nowhere else:
// - Is the one on the device newer than what they had? Then that.
// - Otherwise it's renewed, saved, and only then handed over.
//
// A refresh token works once. matrix.org's login server takes a used one again only as long as nobody has used what it gave out for it, and
// then ends that. So one that couldn't be saved is given up, and the same is renewed again.
// - LOGIN lets only one at a time renew, which saves requests. If a page has it that a phone has put to sleep, the next one takes it away.
//   What protects the login is `replace`: it saves only over the one that was renewed.
// - A request that was given up can reach the server late, and end a newer login. Then the one before works again, so that's kept beside it
//   (BEFORE).
// - An achat from before this has its login in memory, and saves that over any other. It has ENGINE, but not KEEPS. Beside it, the service
//   worker leaves the login alone.
{
  const [ENGINE, KEEPS, LOGIN] = ['achat-engine', 'achat-keeps-login', 'achat-login']
  const [DATABASE, STORE, KEY, BEFORE] = ['achat-session', 'session', 'current', 'before']
  /** Longer than the service worker takes for a renewal. */
  const TAKES_OVER_MS = 9000
  const [TRY_MS, PAUSE_MS] = [3000, 200]
  /** One that runs out sooner isn't handed over any more. */
  const LEFT_MS = 30_000

  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const until = (signal, work) => Promise.race([work, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))])
  /** The browser's storage now and then fails or never answers, and works again a moment later. Each try gets longer, because it may only be slow. */
  const insist = async (signal, act) => {
    for (let ms = TRY_MS; ; ms *= 2) {
      const one = AbortSignal.any([signal, AbortSignal.timeout(ms)])
      try {
        return await until(one, act(one))
      } catch (error) {
        if (signal.aborted) throw error
      }
      await until(signal, new Promise(resolve => setTimeout(resolve, PAUSE_MS)))
    }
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
  /** As the engine stores it: `PersistedSession` in its session.rs. Without `account`, the one that's in use. */
  const read = (stored, account) => {
    const all = stored && JSON.parse(new TextDecoder().decode(stored))
    const {account_id: id, session, store_id: store} = all?.accounts.find(({account_id: id}) => id === (account ?? all.active_account_id)) ?? {}
    return {all, account: id, session, store, tokens: session?.credentials.user ?? session?.credentials}
  }
  /** With the one `before` it. Null if that can't be read, which isn't the same as that there's none. */
  const load = (signal, account) => insist(signal, one => withLogin(one, async database => {
    const store = database.transaction(STORE).objectStore(STORE)
    const [now, before] = await Promise.all([answer(store.get(KEY)), answer(store.get(BEFORE)).catch(() => null)])
    return {...read(now, account), before}
  }))

  /** Only if what's there still has the refresh token `had`. Keeps the one `before` beside it, and until when the new one `lasts`. Resolves once
   *  it's on disk, or won't be. */
  const replace = (signal, account, had, {lasts, ...after}, before) => insist(signal, one => withLogin(one, database => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite', {durability: 'strict'})
    const giveUp = () => {
      try {
        transaction.abort()
      } catch {
        // It's finished, or about to be.
      }
    }
    one.addEventListener('abort', giveUp)
    const store = transaction.objectStore(STORE)
    store.get(KEY).onsuccess = ({target: {result}}) => {
      const {all, tokens} = read(result, account)
      if (tokens?.refresh_token !== had) return
      Object.assign(tokens, after)
      store.put(new TextEncoder().encode(JSON.stringify(all)), KEY)
      store.put({of: after.refresh_token, refresh_token: before, at: Date.now(), lasts}, BEFORE)
    }
    transaction.oncomplete = () => {
      one.removeEventListener('abort', giveUp)
      resolve()
    }
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up'))
  })))

  /** As far as this device knows. Not if it doesn't: renewing it once too often does no harm. */
  const isGood = ({tokens, before}) => {
    const age = before?.of === tokens.refresh_token ? Date.now() - before.at : NaN
    return age >= 0 && age < before.lasts - LEFT_MS
  }

  const homeserverOf = ({resolved_homeserver: resolved, homeserver}) => (resolved ?? homeserver).replace(/\/+$/, '')
  /** For the refresh token. Unencrypted only to this computer, as in the tests. */
  const isSafe = address => typeof address === 'string' && URL.canParse(address) && (new URL(address).protocol === 'https:' || new URL(address).hostname === 'localhost')

  const locks = async () => (await navigator.locks.query()).held
  /** Whether the engine that has the place is one from before this. A page of this version that lost its place while it slept still has KEEPS. */
  const isOlderThere = async () => {
    const held = await locks()
    const engine = held.find(({name}) => name === ENGINE)
    return !!engine && !held.some(({name, clientId}) => name === KEEPS && clientId === engine.clientId)
  }
  const alone = act => {
    let isIn = false
    const enter = () => {
      isIn = true
      return act()
    }
    return navigator.locks.request(LOGIN, {signal: AbortSignal.timeout(TAKES_OVER_MS)}, enter).catch(error => {
      if (isIn) throw error
      return navigator.locks.request(LOGIN, {steal: true}, enter)
    })
  }

  const known = ({session, store, account, tokens: {access_token: token, refresh_token: refresh, user_id: userId, device_id: deviceId}}) =>
    ({homeserver: homeserverOf(session), token, refresh, account, store, userId, deviceId})
  const [OPEN, GONE, NOT, OVER, OLD] = [{why: 'achat is open'}, {why: 'signed out'}, {why: 'not renewed'}, {why: 'not renewed', isOver: true}, {why: 'achat first'}]

  /** `send` asks the server, and `withinMs` is for one renewal. */
  self.keepLogin = ({send, withinMs}) => {
    /** `{fresh}` with the new tokens. Otherwise `isRefused` says whether the server surely won't ever take this one again. */
    const ask = async (signal, {session}, refresh, endpoint) => {
      if (!endpoint) {
        const about = await send(`${homeserverOf(session)}/_matrix/client/v1/auth_metadata`, {signal})
        endpoint = about.ok ? (await about.json()).token_endpoint : undefined
      }
      if (!isSafe(endpoint)) return {isRefused: false}
      const response = await send(endpoint, {method: 'POST', signal, redirect: 'error', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: refresh, client_id: session.credentials.client_id})})
      const {access_token, refresh_token, expires_in: seconds, error} = await response.json().catch(() => ({}))
      if (response.ok && typeof access_token === 'string' && access_token && typeof refresh_token === 'string' && refresh_token) return {fresh: {access_token, refresh_token, lasts: seconds * 1000 || 0}}
      return {isRefused: response.status === 400 && error === 'invalid_grant'}
    }
    const renew = async (signal, {account, userId, deviceId, had, endpoint, needsBefore}) => {
      /** Null if there's none any more. The engine counts its accounts from one again, so after signing out and in it can be somebody else's. */
      const look = async () => {
        const found = await load(signal, account)
        const tokens = found?.tokens
        return tokens?.access_token && tokens.user_id === userId && tokens.device_id === deviceId ? found : null
      }
      let login = await look()
      if (!login) return GONE
      const isNewer = () => login.tokens.refresh_token !== had
      if (isNewer()) {
        if (isGood(login)) return known(login)
        had = login.tokens.refresh_token // The engine would take one that has run out for a failure, and wait before it asks again.
      }
      const before = login.before?.of === had ? login.before.refresh_token : undefined
      const isUnsure = login.before === null
      // Only since there's one keeper it's noted `at` what time a login came. Without that, nobody has renewed it since signing in, or an older achat
      // has. That one may still be open: `isOlderThere` can't tell on an iPad, where a push may come to processes that don't see its locks.
      if (needsBefore && !(before && login.before.at)) return isUnsure ? NOT : OLD
      if (await isOlderThere()) return OPEN
      for (const refresh of before ? [had, before] : [had]) {
        const {fresh, isRefused} = await ask(signal, login, refresh, endpoint)
        if (fresh) {
          await replace(signal, account, had, fresh, refresh)
          login = await look() // or another one was quicker
          if (!login) return GONE
          return await isOlderThere() ? OPEN : {...known(login), isRenewed: true}
        }
        if (!isRefused) return NOT
      }
      login = await look()
      if (!login) return GONE
      return isNewer() ? known(login) : isUnsure ? NOT : OVER
    }
    return {
      /** The login that's on the device, or `{why}` there's none. */
      current: async () => {
        const login = await load(AbortSignal.timeout(withinMs))
        return login?.tokens?.access_token ? known(login) : GONE
      },
      /** A newer login of this `account`, which is this person's on this device, than the one with the refresh token `had`, once it's on the device. Or `{why}` there's none: `isOver` if
       *  the server has refused both that and the one before it. Rejects if nobody can say now. */
      newer: about => {
        const limit = AbortSignal.timeout(TAKES_OVER_MS + withinMs) // also if the browser never answers about the lock
        return until(limit, alone(() => {
          limit.throwIfAborted()
          const signal = AbortSignal.any([limit, AbortSignal.timeout(withinMs)])
          return until(signal, renew(signal, about))
        }))
      },
    }
  }

  // For the service worker.
  const keeper = self.keepLogin({send: (...given) => fetch(...given), withinMs: 8000})
  /** `{homeserver, token, store, userId, deviceId}`, or `{why}` there's none. With `besideEngine` also while one is there. */
  self.borrowLogin = async ({besideEngine}) => (await isOlderThere() || (!besideEngine && (await locks()).some(({name}) => name === ENGINE)) ? OPEN : keeper.current())
  /** For when the server doesn't take a borrowed one any more. */
  self.renewLogin = async ({account, userId, deviceId, refresh}) => (refresh ? keeper.newer({account, userId, deviceId, had: refresh, needsBefore: true}) : NOT)
}

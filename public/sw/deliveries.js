// Files whose message is out, but which the server doesn't have yet (docs/decisions/0030-the-message-first.md). The server has given an address
// for each, and takes the file there for a time. The bytes are as the engine gave them, encrypted, and the key isn't here.
// The engine's worker (src/engine/deliveries.ts) and the service worker both read this.
{
  const [DATABASE, STORE] = ['achat-deliveries', 'files']

  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, {keyPath: 'address'})
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close() // somebody signs out
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  })
  const run = async (mode, act) => {
    const database = await open()
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode, {durability: 'strict'})
        const request = act(transaction.objectStore(STORE))
        transaction.oncomplete = () => resolve(request.result)
        transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up'))
      })
    } finally {
      database.close()
    }
  }
  /** Without making the database: after signing out there is none. */
  const isThere = async () => (await indexedDB.databases()).some(({name}) => name === DATABASE)

  /** Each is a `Delivery` (src/engine/deliveries.ts). */
  self.deliveries = {
    all: async () => (await isThere() ? run('readonly', store => store.getAll()) : []),
    get: async address => (await isThere() ? run('readonly', store => store.get(address)) : undefined),
    put: delivery => run('readwrite', store => store.put(delivery)),
    /** Says whether it was still there to be changed. Another one may have delivered it, or its message was deleted. */
    change: async (address, more) => !!await run('readwrite', store => {
      const found = store.get(address)
      found.onsuccess = () => { if (found.result) store.put({...found.result, ...more}) }
      return found
    }),
    remove: address => run('readwrite', store => store.delete(address)),
  }
  /** What an answer means. Only what the Matrix server itself says is final: a firewall or a hotel's network answers with 403, too. `perhaps`: it
   *  has the file, or another try is still going on, and Synapse says the same for both. */
  self.deliveryEnded = (status, errcode) => {
    if (status >= 200 && status < 300) return 'there'
    if (status === 409) return 'perhaps'
    if (status === 401) return 'login'
    return typeof errcode === 'string' && status >= 400 && status < 500 && ![408, 425, 429].includes(status) ? 'lost' : 'again'
  }
  const ANSWER_MS = 20_000
  /** Whether the server has the file, without getting it. Null if nobody can say now. */
  self.isDelivered = async (send, to, authorization, signal) => {
    const over = new AbortController()
    const end = () => over.abort()
    const timer = setTimeout(end, ANSWER_MS)
    signal?.addEventListener('abort', end) // not `AbortSignal.any`, which WebKit forgets
    try {
      const answer = await send(`${to.replace('/_matrix/media/v3/upload/', '/_matrix/client/v1/media/download/')}?timeout_ms=0`, {headers: {authorization}, signal: over.signal})
      if (answer.ok) return true
      return ['M_NOT_YET_UPLOADED', 'M_NOT_FOUND'].includes((await answer.json()).errcode) ? false : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', end)
      end()
    }
  }

  // Once achat has left the screen. Only one delivers a file at a time, because each begins with the first byte:
  // - Where the browser can deliver in the background, the page gives it each file, once (`giveToBrowser`). It goes on also if the page is frozen or
  //   closed, and the page stops its own try. Chrome lets only a page do that, no service worker.
  // - What's left the service worker delivers (`deliverHere`), once the page has delivered everything, or is gone.
  const DELIVERING = 'achat-delivering'
  let channel
  /** The browser has taken this one, or is done with it. */
  self.tellOfHands = address => (channel ??= new BroadcastChannel(DELIVERING)).postMessage(address)
  /** Removes it once it has surely arrived. What's refused for good is left for the page, which finds out by itself and says so. */
  const settle = async (answer, address, to, authorization) => {
    const end = self.deliveryEnded(answer.status)
    if (end === 'there' || (end === 'perhaps' && await self.isDelivered(fetch, to, authorization))) await self.deliveries.remove(address)
  }
  const requestFor = ({to, file}, {token}) => new Request(to, {method: 'PUT', body: file, headers: {authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream'}})
  /** Those that this person's login may deliver, and that login. */
  const waiting = async () => {
    const all = (await self.deliveries.all()).filter(({lost}) => !lost)
    const login = all.length ? await self.borrowLogin({besideEngine: true}) : {}
    return {login, mine: login.token ? all.filter(({owner, to}) => owner === login.userId && new URL(to).origin === new URL(login.homeserver).origin) : []}
  }
  /** Only for a page. */
  self.giveToBrowser = async ({backgroundFetch: background}) => {
    if (!background) return
    const {login, mine} = await waiting()
    await Promise.allSettled(mine.map(async delivery => {
      const {address, handedOver, file: {size}} = delivery
      if (handedOver || await background.get(address)) return
      await background.fetch(address, requestFor(delivery, login), {title: 'Sending a file', icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}], uploadTotal: size})
      if (await self.deliveries.change(address, {handedOver: true})) self.tellOfHands(address)
      else await (await background.get(address))?.abort() // its message was deleted just now, or somebody signed out
    }))
  }
  const deliverRest = async ({backgroundFetch: background}) => {
    const {login, mine} = await waiting()
    await Promise.allSettled(mine.map(async delivery => {
      const {address, to} = delivery
      if (await background?.get(address) || !await self.deliveries.get(address)) return
      const request = requestFor(delivery, login)
      await settle(await fetch(request), address, to, request.headers.get('authorization'))
    }))
  }
  let resting = null
  self.deliverHere = registration => (resting ??= navigator.locks.request(DELIVERING, () => deliverRest(registration)).finally(() => { resting = null }))
  /** One of those in the background has ended. What didn't work goes on with the page. */
  self.deliveredInBackground = async registration => {
    const [record] = await registration.matchAll()
    const answer = await record?.responseReady.catch(() => null)
    if (answer) await settle(answer, registration.id, record.request.url, record.request.headers.get('authorization'))
    self.tellOfHands(registration.id)
  }
}

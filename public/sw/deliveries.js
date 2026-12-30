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
    const limits = [over.signal, AbortSignal.timeout(ANSWER_MS), ...(signal ? [signal] : [])]
    try {
      const answer = await send(`${to.replace('/_matrix/media/v3/upload/', '/_matrix/client/v1/media/download/')}?timeout_ms=0`, {headers: {authorization}, signal: AbortSignal.any(limits)})
      if (answer.ok) return true
      return ['M_NOT_YET_UPLOADED', 'M_NOT_FOUND'].includes((await answer.json()).errcode) ? false : null
    } catch {
      return null
    } finally {
      over.abort()
    }
  }

  // For the service worker. It waits until the page has delivered everything, or is gone, because beside the page it would send each file twice.
  const DELIVERING = 'achat-delivering'
  /** Removes it once it has surely arrived. What's refused for good is left for the page, which finds out by itself and says so. */
  const settle = async (answer, address, to, authorization) => {
    const end = self.deliveryEnded(answer.status)
    if (end === 'there' || (end === 'perhaps' && await self.isDelivered(fetch, to, authorization))) await self.deliveries.remove(address)
  }
  const deliverOne = async ({address, to, file}, {homeserver, token}, {backgroundFetch: background}) => {
    if (new URL(to).origin !== new URL(homeserver).origin) return
    const authorization = `Bearer ${token}`
    const request = new Request(to, {method: 'PUT', body: file, headers: {authorization, 'content-type': 'application/octet-stream'}})
    if (background) {
      if (await background.get(address)) return
      // It goes on when the browser has ended this worker, and shows that it does.
      const isTaken = await background.fetch(address, request.clone(), {title: 'Sending a file', icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}], uploadTotal: file.size}).then(() => true, () => false)
      if (isTaken && !await self.deliveries.get(address)) await (await background.get(address))?.abort() // its message was deleted just now, or somebody signed out
      if (isTaken) return
    }
    if (await self.deliveries.get(address)) await settle(await fetch(request), address, to, authorization)
  }
  const deliverAll = async registration => {
    const waiting = (await self.deliveries.all()).filter(({lost}) => !lost)
    const login = waiting.length ? await self.borrowLogin({besideEngine: true}) : null
    if (login?.token) await Promise.allSettled(waiting.filter(({owner}) => owner === login.userId).map(delivery => deliverOne(delivery, login, registration)))
  }
  let isWaiting = null
  self.deliverHere = registration => (isWaiting ??= navigator.locks.request(DELIVERING, () => deliverAll(registration)).finally(() => { isWaiting = null }))
  /** How one of those in the background ended. What didn't work goes on once achat is opened. */
  self.deliveredInBackground = async registration => {
    const [record] = await registration.matchAll()
    const answer = await record?.responseReady.catch(() => null)
    if (answer) await settle(answer, registration.id, record.request.url, record.request.headers.get('authorization'))
  }
}

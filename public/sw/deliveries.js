// Files whose message is out, but which the server doesn't have yet (docs/decisions/0030-the-message-first.md). The server has given an address
// for each, and takes the file there for a time. The bytes are as the engine gave them, encrypted, and the key isn't here.
// The engine's worker (src/engine/deliveries.ts), the page (src/engine/backgroundParts.ts) and the service worker read this.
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
    if (typeof errcode !== 'string') return 'again'
    if (status === 401) return 'login'
    return status >= 400 && status < 500 && ![408, 425, 429].includes(status) ? 'lost' : 'again'
  }
  const codeOf = async answer => (await answer.clone().json().catch(() => null))?.errcode
  /** The answer to a download. A server says with 504 that a file isn't there yet, and Cloudflare, which stands before matrix.org, puts a page of its own
   *  in place of that, which a browser hides from achat as if the connection had failed. So then this asks for a file that surely doesn't exist. If the
   *  server says so, only this one is missing. It's asked for once more, because the first time may have been chance.
   *  Not unless it `isOwn`: with 502 a server says that it can't get one from another server, and that looks the same. */
  self.askForFile = async (send, input, init, isOwn = async () => true) => {
    const isClear = async answer => ![502, 504].includes(answer.status) || typeof await codeOf(answer) === 'string'
    const first = await send(input, init).then(answer => ({answer}), error => ({error}))
    if (first.answer && await isClear(first.answer)) return first.answer
    const {url, headers, signal} = new Request(input, init)
    const ask = async address => {
      const answer = signal.aborted ? null : await send(address, {headers, signal}).catch(() => null)
      return answer && await isClear(answer) ? answer : null
    }
    const other = await isOwn() && await ask(url.replace(/\/(?:download|thumbnail)\/([^/?]+)\/.*$/, '/download/$1/none?timeout_ms=0'))
    if (other && await codeOf(other) === 'M_NOT_FOUND') {
      const again = new URL(url)
      again.searchParams.set('timeout_ms', '0')
      const answer = await ask(again.href)
      if (answer) return answer
      if (!signal.aborted) return Object.defineProperty(Response.json({errcode: 'M_NOT_YET_UPLOADED', error: 'It isn’t there yet'}, {status: 504}), 'url', {value: url}) // the engine crashes without an address
    }
    if (first.answer) return first.answer
    throw first.error
  }
  const ANSWER_MS = 20_000
  /** Whether the server has the file, without getting it. Null if nobody can say now. */
  self.isDelivered = async (send, to, authorization, signal) => {
    const over = new AbortController()
    const end = () => over.abort()
    const timer = setTimeout(end, ANSWER_MS)
    signal?.addEventListener('abort', end) // not `AbortSignal.any`, which WebKit forgets
    try {
      const answer = await self.askForFile(send, `${to.replace('/_matrix/media/v3/upload/', '/_matrix/client/v1/media/download/')}?timeout_ms=0`, {headers: {authorization}, signal: over.signal})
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
  // - Where the browser can deliver in the background, the page gives it a file, once (`giveToBrowser`). It goes on also if the page is frozen or
  //   closed, and the page stops its own try. Chrome lets only a page do that, no service worker, and takes one for each tap in achat.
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
  /** Chrome counts these as downloads. After the first it would ask whether achat may download several files, and nobody sees that while achat isn't on
   *  the screen. So the next ones stay with the page. */
  const mayGive = async () => (await navigator.permissions.query({name: 'background-fetch'})).state === 'granted'
  /** It can still be busy with what an earlier visit left. */
  const isServiceWorkerAtIt = async () => (await navigator.locks.query()).held.some(({name, mode}) => name === DELIVERING && mode === 'exclusive')
  const giveAll = async background => {
    if (await isServiceWorkerAtIt()) return
    const {login, mine} = await waiting()
    for (const delivery of mine) {
      const {address, handedOver, file: {size}} = delivery
      if (handedOver || await background.get(address)) continue
      if (!await mayGive()) return
      const isTaken = await background.fetch(address, requestFor(delivery, login), {title: 'Sending a file', icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}], uploadTotal: size})
        .then(() => true, error => console.warn('The browser doesn’t take a file', error)) // such as one that's too large for it
      if (!isTaken) continue
      if (await self.deliveries.change(address, {handedOver: Date.now()})) self.tellOfHands(address)
      else await (await background.get(address))?.abort() // its message was deleted just now, or somebody signed out
    }
  }
  let giving = Promise.resolve()
  /** Only for a page. */
  self.giveToBrowser = async ({backgroundFetch: background}) => {
    if (background) await (giving = giving.catch(() => {}).then(() => giveAll(background)))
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
    // The login ran out on the way, because a server looks at it only once it has all of the file. That's no reason not to try once more.
    if (answer?.status === 401) await self.deliveries.change(registration.id, {handedOver: undefined})
    self.tellOfHands(registration.id)
  }
}

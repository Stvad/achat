// Files whose message is out, but which the server doesn't have yet (docs/decisions/0030-the-message-first.md). The server has given an address
// for each, and takes the file there until a certain time. The bytes are as the engine gave them, encrypted, and the key isn't here.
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

  /** Each is `{address, to, until, file, lost?}`: where it goes and until when, and once the server has refused it for good, `lost` with its status. */
  self.deliveries = {
    /** Without making the database: after signing out there is none. */
    all: async () => ((await indexedDB.databases()).some(({name}) => name === DATABASE) ? run('readonly', store => store.getAll()) : []),
    put: delivery => run('readwrite', store => store.put(delivery)),
    remove: address => run('readwrite', store => store.delete(address)),
  }
  /** What an answer means. 409: it has the file from a try whose answer got lost. */
  self.deliveryEnded = status => (status === 409 || (status >= 200 && status < 300) ? 'there' : status === 401 ? 'login' : status >= 400 && status < 500 && ![408, 425, 429].includes(status) ? 'lost' : 'again')

  // For the service worker, once nobody has achat in front any more. The page may be sending the same file still. Whoever comes second hears
  // that it's there already.
  const deliverOne = async ({address, to, file}, {homeserver, token}, {backgroundFetch: background}) => {
    if (new URL(to).origin !== new URL(homeserver).origin) return
    const request = new Request(to, {method: 'PUT', body: file, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream'}})
    const isWanted = async () => (await self.deliveries.all()).some(one => one.address === address)
    if (background) {
      if (await background.get(address)) return
      // It goes on when the browser has ended this worker, and shows that it does.
      const isTaken = await background.fetch(address, request.clone(), {title: 'Sending a file', icons: [{src: '/icon-192.png', sizes: '192x192', type: 'image/png'}], uploadTotal: file.size}).then(() => true, () => false)
      if (isTaken && !await isWanted()) await (await background.get(address))?.abort() // its message was deleted just now, or somebody signed out
      if (isTaken) return
    }
    if (!await isWanted()) return
    const {status} = await fetch(request)
    if (self.deliveryEnded(status) === 'there') await self.deliveries.remove(address)
  }
  self.deliverHere = async registration => {
    const waiting = (await self.deliveries.all()).filter(({until, lost}) => !lost && Date.now() < until)
    const login = waiting.length ? await self.borrowLogin({besideEngine: true}) : null
    if (login?.token) await Promise.allSettled(waiting.map(delivery => deliverOne(delivery, login, registration)))
  }
  /** How one of those in the background ended. What didn't work goes on once achat is opened. */
  self.deliveredInBackground = async registration => {
    const [record] = await registration.matchAll()
    const answer = await record?.responseReady.catch(() => null)
    if (answer && self.deliveryEnded(answer.status) === 'there') await self.deliveries.remove(registration.id)
  }
}

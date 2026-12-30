// Files whose message is out, but which the server doesn't have yet (docs/decisions/0028-the-message-first.md). The server has given an address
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
    all: () => run('readonly', store => store.getAll()),
    put: delivery => run('readwrite', store => store.put(delivery)),
    remove: address => run('readwrite', store => store.delete(address)),
  }
  /** What an answer means. 409: it has the file from a try whose answer got lost. */
  self.deliveryEnded = status => (status === 409 || (status >= 200 && status < 300) ? 'there' : status === 401 ? 'login' : status >= 400 && status < 500 && ![408, 425, 429].includes(status) ? 'lost' : 'again')
}

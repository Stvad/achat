import * as fake from 'fake-indexeddb'

/** One page's or worker's own way to a device's databases, as in a browser: when it ends, what it was writing is dropped, and nothing of it stays open, or
 *  nobody could delete them any more. An object of its own also because achat changes it (src/engine/openings.ts). */
export const openDatabases = (device: IDBFactory) => {
  const [open, writing] = [new Set<IDBDatabase>(), new Set<IDBTransaction>()]
  let isOver = false
  const follow = (database: IDBDatabase) => {
    if (isOver) return database.close()
    open.add(database)
    const begin = database.transaction.bind(database)
    database.transaction = (...given) => {
      const transaction = begin(...given)
      writing.add(transaction)
      for (const type of ['complete', 'abort']) transaction.addEventListener(type, () => writing.delete(transaction))
      return transaction
    }
  }
  const indexedDB = Object.assign(Object.create(device) as IDBFactory, {
    open: (...given: Parameters<IDBFactory['open']>) => {
      const request = device.open(...given)
      // Before the page hears of it, also of one that's still being made.
      for (const type of ['upgradeneeded', 'success']) request.addEventListener(type, () => { if (!open.has(request.result)) follow(request.result) })
      return request
    },
  })
  const end = () => {
    isOver = true
    writing.forEach(transaction => {
      try {
        transaction.abort()
      } catch {
        // It's done, and about to say so.
      }
    })
    open.forEach(database => database.close())
  }
  return {indexedDB, end}
}

/** The classes that go with it. */
export const DATABASES = Object.fromEntries(Object.entries(fake).filter(([name]) => name.startsWith('IDB')))
export const createDatabases = () => new fake.IDBFactory()

/** The browser's cache, as far as achat uses it: by address, for a page and its workers alike. */
export const createCaches = () => {
  const all = new Map<string, Map<string, Response>>()
  const addressOf = (of: Request | string | URL) => (of instanceof Request ? of.url : String(of))
  return {
    has: async (name: string) => all.has(name), keys: async () => [...all.keys()], delete: async (name: string) => all.delete(name),
    match: async (of: Request | string) => [...all.values()].map(kept => kept.get(addressOf(of))).find(Boolean)?.clone(),
    open: async (name: string) => {
      const kept = all.get(name) ?? new Map<string, Response>()
      all.set(name, kept)
      return {
        match: async (of: Request | string) => kept.get(addressOf(of))?.clone(), put: async (of: Request | string, response: Response) => void kept.set(addressOf(of), response),
        delete: async (of: Request | string) => kept.delete(addressOf(of)), keys: async () => [...kept.keys()].map(url => ({url})),
      }
    },
  }
}

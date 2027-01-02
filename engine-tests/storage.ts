import * as fake from 'fake-indexeddb'
import {onTestFinished, vi} from 'vitest'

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

/** Until `end`, the device can't read the engine's key for encrypted account data. `missed` is how often the engine tried. */
export const withholdAccountDataKey = (isWithheld: () => boolean = () => true) => {
  const prototype = DATABASES.IDBObjectStore!.prototype as IDBObjectStore
  const {get} = prototype
  let missed = 0
  const reading = vi.spyOn(prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name !== 'custom' || key !== 'sable.msc4483.account_data_key' || !isWithheld()) return get.call(this, key)
    missed++
    throw new DOMException('No', 'UnknownError')
  })
  const end = () => reading.mockRestore()
  onTestFinished(end)
  return {missed: () => missed, end}
}

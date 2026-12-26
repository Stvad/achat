import {IDBFactory, IDBKeyRange, IDBObjectStore} from 'fake-indexeddb'
import {vi} from 'vitest'

// The browser's own storage, for tests that open achat again and again. Undo with `vi.unstubAllGlobals`
// and `vi.restoreAllMocks`.

export const emptyStorage = () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  localStorage.clear()
}

/** achat's `drafts` as a page that was just opened has them. From then on, no earlier one can write. */
export const loadDrafts = async () => {
  vi.resetModules() // the open database is kept there
  return (await import('./drafts')).createDrafts
}

/** Undoes the writes that `fails` picks, each at most once: twice in a row is more than achat promises to survive. */
export const failNowAndThen = (fails: readonly boolean[]) => {
  const failed = new Set<string>()
  let writes = 0
  for (const kind of ['put', 'delete'] as const) {
    const write = IDBObjectStore.prototype[kind] as (...given: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, kind).mockImplementation(function (this: IDBObjectStore, ...given: unknown[]) {
      const request = write.apply(this, given)
      const what = JSON.stringify([kind, given])
      if (fails[writes++ % fails.length] && !failed.has(what)) {
        failed.add(what)
        this.transaction.abort()
      }
      return request
    } as never)
  }
}

/** Lets the storage take its next step, and everything that follows from it. */
export const turn = () => new Promise(resolve => setImmediate(resolve))

import {IDBFactory, IDBKeyRange, IDBObjectStore} from 'fake-indexeddb'
import {vi} from 'vitest'
import type {Drafts} from './drafts'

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

interface Heard {
  /** It's on the device now. */
  kept(id: number, piece: number): void
  /** It was asked to go, and has gone. */
  dropping(id: number): void
  dropped(id: number): void
}
/** The same drafts, which say what becomes of the files. With `slowly`, looking for those from before waits for `look`,
 *  once before it reads and once with what it found. */
export const watchFiles = (real: Drafts, slowly: boolean, heard: Heard) => {
  let isClosed = false
  let looks: (() => void)[] = []
  const wait = () => new Promise<void>(resolve => (slowly ? looks.push(resolve) : resolve()))
  const under = new Set<Promise<unknown>>()
  const watched = <T,>(work: Promise<T>, then: (value: T) => void = () => {}) => {
    const all = work.then(value => {
      if (!isClosed) then(value)
      return value
    })
    under.add(all)
    void all.finally(() => under.delete(all))
    return all
  }
  const drafts: Drafts = {...real, files: {
    ...real.files,
    all: part => watched((async () => {
      await wait()
      const found = await real.files.all(part)
      await wait()
      return found
    })()),
    keep: (part, place, id, value, piece = 0) => watched(real.files.keep(part, place, id, value, piece), isKept => isKept && heard.kept(id, piece)),
    drop: (part, place, id) => {
      heard.dropping(id)
      return watched(real.files.drop(part, place, id), () => heard.dropped(id))
    },
  }}
  return {
    drafts,
    look: () => {
      const waiting = looks
      looks = []
      waiting.forEach(go => go())
    },
    isBusy: () => under.size > 0,
    /** achat has closed. What's still under way may be done or not. */
    close: () => { isClosed = true },
  }
}

/** The browser's storage with room for so many characters. */
export const storageOf = (room: number) => {
  const space = {room}
  const real = localStorage
  const sizeOf = (key: string) => key.length + real.getItem(key)!.length
  vi.stubGlobal('localStorage', new Proxy(real, {get: (_, name) => (...given: string[]) => {
    const [key, value] = given
    if (name === 'setItem') {
      const more = key.length + value.length - (real.getItem(key) === null ? 0 : sizeOf(key))
      // Browsers let it through if it's no longer than what it replaces.
      if (more > 0 && Object.keys(real).reduce((sum, one) => sum + sizeOf(one), more) > space.room) throw new DOMException('full', 'QuotaExceededError')
    }
    return (real[name as 'getItem'] as (...given: string[]) => unknown)(...given)
  }}))
  return space
}

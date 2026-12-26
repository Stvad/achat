/** A file or sound that's kept, with its pieces in order. */
export interface KeptFile {
  place: string
  id: number
  pieces: readonly unknown[]
}

/**
 * What someone wrote, picked or recorded and hasn't sent yet, kept on this device for when achat
 * closes. No server hears of it.
 *
 * A `part` is what it belongs to, such as the text box or the form for a new group. A `place` is
 * where it is, such as a room.
 */
export interface Drafts {
  /** By place. Another version of achat may have written it, so check it before use. */
  saved(part: string): ReadonlyMap<string, unknown>
  /** Done when this returns, so nothing is lost if the phone closes achat right then. Null forgets it. */
  save(part: string, place: string, value: unknown): void
  /** For what's too big for that, such as photos. It takes a moment to be on the device. */
  files: {
    /** The oldest first. One without its first piece is left out, because it can't be used. */
    all(part: string): Promise<readonly KeptFile[]>
    /** Goes up with each. */
    newId(): number
    /** `piece` counts from 0. Never rejects: what can't be kept can still be sent. */
    keep(part: string, place: string, id: number, value: unknown, piece?: number): Promise<void>
    drop(part: string, place: string, id: number): Promise<void>
  }
}

const TEXT = 'achat.draft '
/** Signing out deletes every database named `achat…`. */
const DATABASE = 'achat-drafts'
const STORE = 'pieces'

/** Which of them may write: the last one made, until its place is taken or everything is forgotten. */
let current: object | null = null

/** For a tab that lost its place to another while it was frozen. It would write over what's newer. */
export const closeDrafts = (): void => { current = null }

const keysWith = (start: string) => Object.keys(localStorage).filter(key => key.startsWith(start))

/** For signing out. The files go with the other databases. */
export const forgetDrafts = async (): Promise<void> => {
  closeDrafts()
  keysWith(TEXT).forEach(key => localStorage.removeItem(key))
}

/** Whether signing out would delete something that wasn't sent. */
export const hasDrafts = async (): Promise<boolean> => {
  if (keysWith(TEXT).length > 0) return true
  const store = await open().then(database => database.transaction(STORE).objectStore(STORE)).catch(() => null)
  return !!store && await settled(store.count()) > 0
}

const settled = <T,>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })

let database: Promise<IDBDatabase> | undefined
const open = (): Promise<IDBDatabase> => {
  if (database) return database
  const opening = (async () => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    const opened = await settled(request)
    const forget = () => { database = undefined }
    // Signing out waits for this.
    opened.onversionchange = () => {
      forget()
      opened.close()
    }
    opened.onclose = forget
    return opened
  })()
  database = opening
  opening.catch(() => { database = undefined })
  return opening
}

/** Safari's storage fails now and then, and works again a moment later. */
const twice = <T,>(act: () => Promise<T>): Promise<T> => act().catch(act)

type PieceKey = [userId: string, part: string, place: string, id: number, piece: number]
/** Every key that starts like this: a list comes after all numbers and words. */
const startingWith = (...start: IDBValidKey[]) => IDBKeyRange.bound(start, [...start, []])

export const createDrafts = (userId: string): Drafts => {
  const me = current = {}
  const mayWrite = () => current === me
  const change = async (act: (store: IDBObjectStore) => void) => {
    try {
      await twice(async () => {
        const opened = mayWrite() && await open()
        if (!opened || !mayWrite()) return
        const transaction = opened.transaction(STORE, 'readwrite')
        act(transaction.objectStore(STORE))
        await committed(transaction)
      })
    } catch (error) {
      console.warn('What isn’t sent yet couldn’t be kept', error)
    }
  }
  let lastId = 0
  return {
    saved: part => {
      const start = `${TEXT}${userId} ${part} `
      return new Map(keysWith(start).flatMap(key => {
        try {
          return [[key.slice(start.length), JSON.parse(localStorage.getItem(key)!) as unknown] as const]
        } catch {
          return []
        }
      }))
    },
    save: (part, place, value) => {
      if (!mayWrite()) return
      const key = `${TEXT}${userId} ${part} ${place}`
      try {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, JSON.stringify(value))
      } catch (error) {
        console.warn('What isn’t sent yet couldn’t be kept', error)
      }
    },
    files: {
      all: async part => {
        const [keys, values] = await twice(async () => {
          const store = (await open()).transaction(STORE).objectStore(STORE)
          const range = startingWith(userId, part)
          return Promise.all([settled(store.getAllKeys(range)) as Promise<PieceKey[]>, settled(store.getAll(range)) as Promise<unknown[]>])
        })
        const files = new Map<string, {place: string; id: number; first: number; pieces: unknown[]}>()
        keys.forEach(([, , place, id, piece], i) => {
          const name = `${id} ${place}`
          files.set(name, files.get(name) ?? {place, id, first: piece, pieces: []})
          files.get(name)!.pieces.push(values[i])
        })
        return [...files.values()].filter(({first}) => first === 0).sort((a, b) => a.id - b.id).map(({place, id, pieces}) => ({place, id, pieces}))
      },
      newId: () => (lastId = Math.max(lastId + 1, Date.now())),
      keep: (part, place, id, value, piece = 0) => change(store => store.put(value, [userId, part, place, id, piece] satisfies PieceKey)),
      drop: (part, place, id) => change(store => store.delete(startingWith(userId, part, place, id))),
    },
  }
}

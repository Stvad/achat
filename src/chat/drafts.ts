/** A file or sound that's kept, with its pieces in order. There's a gap where one couldn't be kept. */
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
  /** By place, with what `texts` says isn't on the device. Another version of achat may have written it, so check it before use. */
  saved(part: string): ReadonlyMap<string, unknown>
  /** Done when this returns, so nothing is lost if the phone closes achat right then. Null forgets it. */
  save(part: string, place: string, value: unknown): void
  texts: {
    /** Whether everything given to `save` is on the device. Not if it has no room left. */
    areKept(): boolean
    subscribe(listener: () => void): () => void
  }
  /** For what's too big for that, such as photos. It takes a moment to be on the device. */
  files: {
    /** What was there before, the oldest first: nothing with an id from this `newId`, however long the look
     *  takes. One without its first piece can't be used, and is forgotten. */
    all(part: string): Promise<readonly KeptFile[]>
    /** Goes up with each. */
    newId(): number
    /** `piece` counts from 0. False if it isn't on the device, but can still be sent: then whoever holds it has
     *  to say so. Never rejects. */
    keep(part: string, place: string, id: number, value: unknown, piece?: number): Promise<boolean>
    /** Says that one waits there that's too large for `keep`, until it's dropped or achat closes. */
    hold(part: string, place: string, id: number): void
    /** For what was sent or thrown away. It's never there again from when this returns, also if achat closes right then.
     *  Resolves once it's deleted, or can't be for now. */
    drop(part: string, place: string, id: number): Promise<void>
    /** Everywhere that something waits, whatever part it belongs to. The same object until it changes. */
    places(): ReadonlySet<string>
    subscribe(listener: () => void): () => void
  }
}

/** Signing out makes room by it (src/engine/device.ts). */
const TEXT = 'achat.draft '
/** Files that were sent or thrown away and may still be in the database. Deleting there takes a moment, and never
 *  happens if the page ends just then. */
const DROPPED = 'achat.dropped '
type FileKey = [userId: string, part: string, place: string, id: number]
const noteOf = (...file: FileKey) => DROPPED + JSON.stringify(file)
/** Signing out deletes every database named `achat…`. */
const DATABASE = 'achat-drafts'
const STORE = 'pieces'

/** Names the `Drafts` made last, in whichever tab. Only that one may write: a tab that was frozen while
 *  another took its place would write over what's newer, or bring back what signing out deleted. */
const OWNER = 'achat.drafts-owner'

const keysWith = (start: string) => Object.keys(localStorage).filter(key => key.startsWith(start))
const droppedFiles = (userId: string) => keysWith(DROPPED).flatMap(key => {
  try {
    const [owner, part, place, id] = JSON.parse(key.slice(DROPPED.length)) as Partial<FileKey>
    return owner === userId && typeof id === 'number' ? [{part: part!, place: place!, id}] : []
  } catch {
    return []
  }
})

/** For signing out. The files go with the other databases. */
export const forgetDrafts = async (): Promise<void> => {
  localStorage.removeItem(OWNER)
  ;[TEXT, DROPPED].flatMap(keysWith).forEach(key => localStorage.removeItem(key))
}

const COUNT_MS = 2000
/** Whether signing out would delete something that wasn't sent. Yes if the browser can't tell. */
export const hasDrafts = async (): Promise<boolean> => {
  if (keysWith(TEXT).length > 0) return true
  const count = open().then(opened => settled(opened.transaction(STORE).objectStore(STORE).count()))
  return Promise.race([count.then(files => files > 0), new Promise<true>(resolve => setTimeout(() => resolve(true), COUNT_MS))]).catch(() => true)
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
const twice = <T,>(act: () => Promise<T>): Promise<T> => act().catch(() => {
  database = undefined
  return act()
})

type PieceKey = [...file: FileKey, piece: number]
/** Every key that starts like this: a list comes after all numbers and words. */
const startingWith = (...start: IDBValidKey[]) => IDBKeyRange.bound(start, [...start, []])

export const createDrafts = (userId: string): Drafts => {
  /** As long as the last one, so it can take its place even on a full device. */
  const me = crypto.randomUUID()
  let claimed = true
  try {
    localStorage.setItem(OWNER, me)
  } catch (error) {
    claimed = false
    console.warn('What isn’t sent yet can’t be kept', error)
  }
  const mayWrite = () => localStorage.getItem(OWNER) === me
  /** Texts that aren't on the device, by their key there. */
  const unkept = new Map<string, string>()
  const textListeners = new Set<() => void>()
  const write = (key: string, text: string | null) => {
    if (!mayWrite()) {
      if (claimed || text === null) unkept.delete(key) // another tab has it now, or it was deleted
      else unkept.set(key, text)
      return
    }
    try {
      if (text === null) localStorage.removeItem(key)
      else localStorage.setItem(key, text)
      unkept.delete(key)
    } catch (error) {
      console.warn('What isn’t sent yet couldn’t be kept', error)
      unkept.set(key, text!)
    }
  }
  const change = async (act: (store: IDBObjectStore) => void, otherwise = 'What isn’t sent yet couldn’t be kept'): Promise<boolean> => {
    try {
      return await twice(async () => {
        const opened = mayWrite() && await open()
        if (!opened || !mayWrite()) return false
        const transaction = opened.transaction(STORE, 'readwrite')
        act(transaction.objectStore(STORE))
        await committed(transaction)
        return true
      })
    } catch (error) {
      if (mayWrite()) console.warn(otherwise, error)
      return false
    }
  }
  /** What waits in each place. */
  const waiting = new Map<string, Set<string>>()
  let places: ReadonlySet<string> = new Set()
  const listeners = new Set<() => void>()
  const note = (part: string, place: string, id: number, isThere: boolean) => {
    const there = waiting.get(place) ?? new Set()
    if (isThere) there.add(`${part} ${id}`)
    else there.delete(`${part} ${id}`)
    waiting.set(place, there)
    if (there.size > 0 === places.has(place)) return
    places = new Set([...waiting].flatMap(([one, ids]) => (ids.size ? [one] : [])))
    listeners.forEach(listener => listener())
  }
  /** Never used again. A look at the device, or a second try to keep one, can come after it was dropped. */
  const dropped = new Set<string>()
  twice(async () => settled((await open()).transaction(STORE).objectStore(STORE).getAllKeys(startingWith(userId))) as Promise<PieceKey[]>).then(
    keys => keys.forEach(([, part, place, id]) => dropped.has(`${part} ${id}`) || note(part, place, id, true)),
    error => console.warn('Files that wait can’t be looked up', error))
  const drop: Drafts['files']['drop'] = async (part, place, id) => {
    dropped.add(`${part} ${id}`)
    note(part, place, id, false)
    const itsNote = noteOf(userId, part, place, id)
    try {
      if (mayWrite()) localStorage.setItem(itsNote, '')
    } catch {
      // There's no room. Then deleting it has to work.
    }
    if (await change(store => store.delete(startingWith(userId, part, place, id)), 'What was sent or thrown away couldn’t be deleted yet')) localStorage.removeItem(itsNote)
  }
  droppedFiles(userId).forEach(({part, place, id}) => void drop(part, place, id))
  let lastId = 0
  const made = new Set<number>()
  return {
    saved: part => {
      const start = `${TEXT}${userId} ${part} `
      const here = [...unkept.keys()].filter(key => key.startsWith(start))
      return new Map([...new Set([...keysWith(start), ...here])].flatMap(key => {
        try {
          return [[key.slice(start.length), JSON.parse(unkept.get(key) ?? localStorage.getItem(key)!) as unknown] as const]
        } catch {
          return []
        }
      }))
    },
    save: (part, place, value) => {
      const wereKept = unkept.size === 0
      const key = `${TEXT}${userId} ${part} ${place}`
      write(key, value === null ? null : JSON.stringify(value))
      unkept.forEach((text, other) => write(other, text)) // there may be room now
      if (wereKept !== (unkept.size === 0)) textListeners.forEach(listener => listener())
    },
    texts: {
      areKept: () => unkept.size === 0,
      subscribe: listener => {
        textListeners.add(listener)
        return () => textListeners.delete(listener)
      },
    },
    files: {
      all: async part => {
        const [keys, values] = await twice(async () => {
          const store = (await open()).transaction(STORE).objectStore(STORE)
          const range = startingWith(userId, part)
          return Promise.all([settled(store.getAllKeys(range)) as Promise<PieceKey[]>, settled(store.getAll(range)) as Promise<unknown[]>])
        })
        const files: {place: string; id: number; pieces: unknown[]}[] = []
        // In the order of their keys, so a file's pieces follow each other.
        keys.forEach(([, , place, id, piece], i) => {
          if (made.has(id) || dropped.has(`${part} ${id}`)) return
          if (piece === 0) files.push({place, id, pieces: []})
          const last = files.at(-1)
          if (last?.id === id && last.place === place) last.pieces[piece] = values[i]
          else void drop(part, place, id)
        })
        return files.sort((a, b) => a.id - b.id)
      },
      newId: () => {
        // With a fraction by chance: after the clock went back, a new file must not take the place of one that waits.
        lastId = Math.max(lastId + 1, Date.now() + Math.random())
        made.add(lastId)
        return lastId
      },
      keep: (part, place, id, value, piece = 0) => {
        const isDropped = () => dropped.has(`${part} ${id}`)
        if (isDropped()) return Promise.resolve(false)
        note(part, place, id, true)
        return change(store => isDropped() || store.put(value, [userId, part, place, id, piece] satisfies PieceKey))
      },
      hold: (part, place, id) => note(part, place, id, true),
      drop,
      places: () => places,
      subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
}

/** Transcripts that are only on this device. Signing out deletes every database named `achat…`. */
const NAME = 'achat-transcripts'
const STORE = 'transcripts'
/** Long after that they're quick to make again, and a message deleted meanwhile leaves nothing here. */
const KEPT_MS = 90 * 24 * 60 * 60 * 1000

interface Saved {
  text: string
  at: number
}

export interface Transcripts {
  get(eventId: string): Promise<string | null>
  save(eventId: string, text: string): Promise<void>
}

const settled = <T,>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const removeOld = (store: IDBObjectStore) => {
  const request = store.openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    if ((cursor.value as Saved).at < Date.now() - KEPT_MS) cursor.delete()
    cursor.continue()
  }
}

export const openTranscripts = (): Transcripts => {
  let gone = false
  const open = async () => {
    const request = indexedDB.open(NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    const database = await settled(request)
    // Signing out waits for this, and nothing may be saved after it.
    database.onversionchange = () => {
      gone = true
      database.close()
    }
    removeOld(database.transaction(STORE, 'readwrite').objectStore(STORE))
    return database
  }
  let database: Promise<IDBDatabase> | undefined
  const store = async (mode: IDBTransactionMode) => {
    if (gone) return null
    const opened = await (database ??= open())
    return gone ? null : opened.transaction(STORE, mode).objectStore(STORE)
  }
  return {
    get: async eventId => {
      const from = await store('readonly')
      return from ? ((await settled(from.get(eventId)) as Saved | undefined)?.text ?? null) : null
    },
    save: async (eventId, text) => {
      const to = await store('readwrite')
      if (to) await settled(to.put({text, at: Date.now()} satisfies Saved, eventId))
    },
  }
}

// What waits to be sent is kept by matrix-sdk-indexeddb (state_store), and the engine reads it anew for each thing it sends. What this reads there are
// `PersistedQueuedRequest` and `DependentQueuedRequest`. In any other form this fails, and it's left alone. Goes once the library sees by itself that such an upload is done (#1112).
const OF_A_LOGIN = /^achat-account-[^:]+$/ // what its other databases are called has `::` in it
const [WAITING, AFTER] = ['room_send_queue', 'room_dependent_send_queue']
/** The engine's start waits for this, and the browser's storage now and then never answers. */
const WITHIN_MS = 2000

interface Waiting {transaction_id: string; kind?: {MediaUpload?: object} | null; error?: unknown}
/** What's sent after something else, for an upload its message. `parent_key` is where the server has the file. */
interface After {parent_transaction_id: string; parent_key?: unknown}

/** Nobody needs it any more: what comes after it has the file's address already, or has gone on with it, and then the engine has moved the file's content away. */
const isFinished = ({transaction_id: id, kind, error}: Waiting, after: readonly After[]) => {
  if (!kind?.MediaUpload) return false
  const its = after.filter(one => one.parent_transaction_id === id)
  return its.length ? its.every(one => !!one.parent_key) : error === 'MissingMediaContent'
}

const answerOf = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error!)
})

const takeOutOf = async (database: IDBDatabase) => {
  if (![WAITING, AFTER].every(name => database.objectStoreNames.contains(name))) return
  // Both in one, so that the engine of another tab can't change either meanwhile.
  const both = database.transaction([WAITING, AFTER], 'readwrite')
  const waiting = both.objectStore(WAITING)
  for (const room of await answerOf(waiting.getAllKeys())) {
    const all = await answerOf<Waiting[]>(waiting.get(room))
    const after = await answerOf<After[] | undefined>(both.objectStore(AFTER).get(room)) ?? []
    const left = all.filter(one => !isFinished(one, after))
    if (left.length === all.length) continue
    if (left.length) await answerOf(waiting.put(left, room))
    else await answerOf(waiting.delete(room))
  }
}

/**
 * If achat ends just as a file was uploaded, the engine may have noted that the file's message can go, but not yet that the upload is done. It would try
 * that again, without the content, and then hold up everything else in the room for good, with nothing to show for it. This notes it, before the engine
 * starts. Never rejects.
 */
export const takeOutFinishedUploads = async (databases: IDBFactory): Promise<void> => {
  const work = async () => {
    for (const {name} of await databases.databases()) {
      if (!name || !OF_A_LOGIN.test(name)) continue
      const database = await answerOf(databases.open(name))
      try {
        await takeOutOf(database)
      } finally {
        database.close()
      }
    }
  }
  await Promise.race([
    work().catch(error => console.warn('What waits to be sent can’t be looked through', error)),
    new Promise<void>(resolve => { setTimeout(resolve, WITHIN_MS) }),
  ])
}

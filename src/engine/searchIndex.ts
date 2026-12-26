import type {SableCore} from './generated/sable_wasm.js'

/** Where the search worker keeps its files, and nothing else does. It chooses the name itself. */
const FOLDER = '.opfs-sahpool'
const ON_DISK = 'achat.search-index-on-disk'
const CLOSED_MS = 5000
const RETRY_MS = 100

/** Remembers that the index goes to disk here. In a private window it can't, and only stays in memory. */
export const noteSearchIndex = () => {
  navigator.storage?.getDirectory?.().then(() => localStorage.setItem(ON_DISK, 'yes'), () => {})
}

/** Without the index the engine can search only unencrypted rooms, on the server. It has to be there
 *  from the start: the engine soon reads how far it got, and without that fetches all history again. */
export const attachSearchIndex = (core: SableCore) => {
  const worker = new Worker(new URL('./searchWorker.ts', import.meta.url), {type: 'module'})
  worker.onerror = event => console.warn('Search in encrypted rooms doesn’t work here', event.message)
  const {port1, port2} = new MessageChannel()
  worker.postMessage(port1, [port1])
  core.attachSearchPort(port2)
}

/** Null where there is none, as in a private window. Fails if there was one before. */
const openStorage = async () => {
  try {
    return await navigator.storage.getDirectory()
  } catch (error) {
    if (localStorage.getItem(ON_DISK)) throw error
    return null
  }
}

/** Deletes the index, which has the text of messages in it. Rejects if it may still be there.
 *  Only while `wanted`: a new login's index must stay, as the engine wouldn't fill it a second time. */
export const deleteSearchIndex = async (wanted: () => boolean): Promise<void> => {
  const deadline = Date.now() + CLOSED_MS
  for (;;) {
    try {
      const root = await openStorage()
      if (!wanted()) return
      await root?.removeEntry(FOLDER, {recursive: true})
      return localStorage.removeItem(ON_DISK)
    } catch (error) {
      if ((error as DOMException).name === 'NotFoundError') return localStorage.removeItem(ON_DISK)
      // The worker that had it open ends a moment after the engine does.
      if (Date.now() > deadline) throw error
      await new Promise(resolve => setTimeout(resolve, RETRY_MS))
    }
  }
}

import type {SableCore} from './generated/sable_wasm.js'

/** Where the search worker keeps its files, and nothing else does. It chooses the name itself. */
const FOLDER = '.opfs-sahpool'
const CLOSED_MS = 5000
const RETRY_MS = 100

/** Without the index the engine can search only unencrypted rooms, on the server. */
export const attachSearchIndex = (core: SableCore) => {
  const worker = new Worker(new URL('./searchWorker.ts', import.meta.url), {type: 'module'})
  worker.onerror = event => console.warn('Search in encrypted rooms doesn’t work here', event.message)
  const {port1, port2} = new MessageChannel()
  worker.postMessage(port1, [port1])
  core.attachSearchPort(port2)
}

/** Deletes the index, which has the text of messages in it. Rejects if it may still be there. */
export const deleteSearchIndex = async (): Promise<void> => {
  // Some browsers have no such storage, or none in a private window. Then the index was only in memory.
  const root = await navigator.storage?.getDirectory?.().catch(() => null)
  if (!root) return
  const deadline = Date.now() + CLOSED_MS
  for (;;) {
    try {
      return await root.removeEntry(FOLDER, {recursive: true})
    } catch (error) {
      if ((error as DOMException).name === 'NotFoundError') return
      // The worker that had it open ends a moment after the engine does.
      if (Date.now() > deadline) throw error
      await new Promise(resolve => setTimeout(resolve, RETRY_MS))
    }
  }
}

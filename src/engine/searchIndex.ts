import type {SableCore} from './generated/sable_wasm.js'

/** Where the search worker keeps its files, and nothing else does. It chooses the name itself. */
const FOLDER = '.opfs-sahpool'
const ON_DISK = 'achat.search-index-on-disk'
const CLOSED_MS = 5000
const HICCUP_MS = 1000
const RETRY_MS = 100

/** Remembers that the index goes to disk here. In a private window it can't, and only stays in memory. */
export const noteSearchIndex = () => {
  navigator.storage?.getDirectory?.().then(() => localStorage.setItem(ON_DISK, 'yes'), () => {})
}

/** Starts the worker with the index, and gives the engine a way to it, again whenever the worker has to be replaced: if one didn't load, the engine would
 *  wait for its answers and then find nothing. Returns what ends it.
 *  The page starts it, not the engine's worker: a worker inside another one sometimes outlives its page in WebKit, where nothing can reach it any more, and
 *  keeps the files open. Then nobody can search or sign out until the browser ends. */
export const startSearchIndex = (give: (port: MessagePort) => void, retryMs = 1000): (() => void) => {
  const worker = new Worker(new URL('./searchWorker.ts', import.meta.url), {type: 'module'})
  let end = () => worker.terminate()
  worker.onerror = event => {
    event.preventDefault() // or it counts as a crash of achat
    console.warn('Search in encrypted rooms doesn’t work here yet', event.message)
    worker.onerror = null
    worker.terminate()
    const timer = setTimeout(() => { end = startSearchIndex(give, retryMs * 2) }, retryMs)
    end = () => clearTimeout(timer)
  }
  const {port1, port2} = new MessageChannel()
  worker.postMessage(port1, [port1])
  give(port2)
  return () => end()
}

/** The engine's end of that. Without the index it can search only unencrypted rooms, on the server. */
export const createSearchPorts = () => {
  const first = Promise.withResolvers<void>()
  let newest: MessagePort
  let engine: Pick<SableCore, 'attachSearchPort'> | undefined
  return {
    take: (port: MessagePort) => {
      newest = port
      engine?.attachSearchPort(port)
      first.resolve()
    },
    /** Before the engine does anything: it soon reads how far the index got, and without it fetches all history again. */
    attach: async (core: Pick<SableCore, 'attachSearchPort'>) => {
      await first.promise
      engine = core
      core.attachSearchPort(newest)
    },
  }
}

class NoStorage extends Error {}

const openStorage = async () => {
  try {
    return await navigator.storage.getDirectory()
  } catch (cause) {
    throw new NoStorage('The browser’s file storage can’t be reached.', {cause})
  }
}

/** Deletes the index, which has the text of messages in it. Rejects if it may still be there.
 *  Only while `wanted`: a new login would have to fetch and read all history again. */
export const deleteSearchIndex = async (wanted: () => boolean): Promise<void> => {
  const started = Date.now()
  for (;;) {
    try {
      const root = await openStorage()
      if (!wanted()) return
      await root.removeEntry(FOLDER, {recursive: true})
      return localStorage.removeItem(ON_DISK)
    } catch (error) {
      if ((error as DOMException).name === 'NotFoundError') return localStorage.removeItem(ON_DISK)
      const waited = Date.now() - started
      // A private window has none, and never had. But Safari's also fails now and then.
      if (error instanceof NoStorage && !localStorage.getItem(ON_DISK) && waited > HICCUP_MS) return
      // The worker that had it open ends a moment after the engine does.
      if (waited > CLOSED_MS) throw error
      await new Promise(resolve => setTimeout(resolve, RETRY_MS))
    }
  }
}

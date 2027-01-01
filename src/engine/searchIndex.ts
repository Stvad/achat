import type {SableCore} from './generated/sable_wasm.js'
import {holdLifeline} from './lifeline'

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

/** For the page to start the worker with the index. `port` leads to the engine, and the worker ends with the engine that has the `lifeline`. */
export interface SearchRequest {port: MessagePort; lifeline: string}

/** Without the index the engine can search only unencrypted rooms, on the server. It has to be there
 *  from the start: the engine soon reads how far it got, and without that fetches all history again.
 *  Returns what replaces a worker that didn't load, as the engine would wait for its answers and then find nothing. */
export const attachSearchIndex = (core: Pick<SableCore, 'attachSearchPort'>, askPage: (request: SearchRequest) => void, retryMs = 1000): (() => void) => {
  const lifeline = holdLifeline()
  const attach = () => {
    const {port1, port2} = new MessageChannel()
    core.attachSearchPort(port2)
    lifeline.then(lifeline => askPage({port: port1, lifeline}), error => console.warn('Search in encrypted rooms doesn’t work here', error))
  }
  attach()
  return () => {
    setTimeout(attach, retryMs)
    retryMs *= 2
  }
}

/** Only the page may start it: in WebKit a worker inside another one can outlive its page and keep the files open (docs/architecture.md). */
export const startSearchWorker = (request: SearchRequest, onFailed: () => void): Worker => {
  const worker = new Worker(new URL('./searchWorker.ts', import.meta.url), {type: 'module'})
  worker.onerror = event => {
    event.preventDefault() // or it counts as a crash of achat
    console.warn('Search in encrypted rooms doesn’t work here yet', event.message)
    worker.onerror = null
    worker.terminate()
    onFailed()
  }
  worker.postMessage(request, [request.port])
  return worker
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

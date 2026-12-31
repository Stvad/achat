// One device with achat on it, without a browser. achat's own code runs unchanged, with the real engine and against a real homeserver: the page's part without its
// screens, and the worker. Each has a world of its own here, with what a browser would give it. What's stored outlives them, as on a phone.
import {IDBCursor, IDBCursorWithValue, IDBDatabase, IDBFactory, IDBIndex, IDBKeyRange, IDBObjectStore, IDBOpenDBRequest, IDBRequest, IDBTransaction, IDBVersionChangeEvent} from 'fake-indexeddb'
import {Window} from 'happy-dom'
import {type Bundles, ORIGIN, readEngine} from './bundle.ts'
import {createLocks} from './locks.ts'

const DATABASES = {IDBCursor, IDBCursorWithValue, IDBDatabase, IDBFactory, IDBIndex, IDBKeyRange, IDBObjectStore, IDBOpenDBRequest, IDBRequest, IDBTransaction, IDBVersionChangeEvent}

const createStorage = () => {
  const kept = new Map<string, string>()
  const methods = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (at: number) => [...kept.keys()][at] ?? null,
  }
  return new Proxy(methods, {
    get: (_, name) => name === 'length' ? kept.size : Reflect.get(methods, name) ?? kept.get(name as string),
    ownKeys: () => [...kept.keys()],
    getOwnPropertyDescriptor: (_, name) => kept.has(name as string) ? {value: kept.get(name as string), enumerable: true, configurable: true, writable: true} : undefined,
  }) as unknown as Storage
}

let clients = 0
export const createDevice = (bundles: Bundles) => {
  const locks = createLocks()
  const [indexedDB, localStorage] = [new IDBFactory(), createStorage()]
  const channels = new Map<string, Set<{owner: string; hear: (data: unknown) => void}>>()
  /** Sees each request before it goes out, and may answer it, hold it back or refuse it. */
  const network = {isOnline: true, between: null as ((request: Request, send: (request: Request) => Promise<Response>) => Promise<Response>) | null}

  const send = async (request: Request) => {
    if (!network.isOnline) throw new TypeError('Failed to fetch')
    return fetch(request)
  }
  const askNetwork = (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input instanceof Request ? input : new URL(input, ORIGIN), init)
    if (request.url.startsWith(ORIGIN)) return Promise.resolve(request.url.endsWith('.wasm') ? new Response(readEngine(), {headers: {'content-type': 'application/wasm'}}) : new Response(null, {status: 404}))
    return network.between ? network.between(request, send) : send(request)
  }

  /** A page or a worker: what its script finds, and `end`, after which nothing of it goes on. */
  const createWorld = (more: object) => {
    const id = `client-${++clients}`
    const target = new EventTarget()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const workers = new Set<{terminate(): void}>()
    const ended = new AbortController()
    const never = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => { work.then(value => { if (!ended.signal.aborted) resolve(value) }, error => { if (!ended.signal.aborted) reject(error) }) })
    const timed = (start: typeof setTimeout | typeof setInterval) => (act: (...given: unknown[]) => void, ms?: number, ...given: unknown[]) => {
      if (ended.signal.aborted) return
      const timer = start(() => act(...given), ms)
      timers.add(timer)
      return timer
    }
    const forget = (timer: ReturnType<typeof setTimeout>) => {
      timers.delete(timer)
      clearTimeout(timer)
    }
    class Channel {
      onmessage: ((event: {data: unknown}) => void) | null = null
      readonly #mine = {owner: id, hear: (data: unknown) => this.onmessage?.({data})}
      readonly #all
      constructor(name: string) {
        this.#all = channels.get(name) ?? new Set()
        channels.set(name, this.#all.add(this.#mine))
      }
      postMessage(data: unknown) {
        const copy = structuredClone(data)
        this.#all.forEach(one => one !== this.#mine && setImmediate(() => this.#all.has(one) && one.hear(copy)))
      }
      close() { this.#all.delete(this.#mine) }
    }
    const world: Record<string, unknown> = {
      ...DATABASES, localStorage,
      indexedDB: Object.create(indexedDB) as IDBFactory, // an object of its own in each, as achat changes it (src/engine/openings.ts)
      navigator: {userAgent: 'Node', language: 'en', locks: locks.forClient(id), get onLine() { return network.isOnline }},
      location: new URL(ORIGIN),
      caches: {match: async () => undefined, has: async () => false, keys: async () => [], delete: async () => false, open: async () => ({match: async () => undefined, put: async () => {}, keys: async () => [], delete: async () => false})},
      fetch: (...given: Parameters<typeof askNetwork>) => never(askNetwork(...given)),
      setTimeout: timed(setTimeout), setInterval: timed(setInterval), clearTimeout: forget, clearInterval: forget,
      BroadcastChannel: Channel,
      Worker: class {
        constructor(url: URL) {
          const worker = createWorker(url)
          workers.add(worker)
          return worker
        }
      },
      addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target),
      ...more,
    }
    // What isn't given is as in Node: `performance`, `Response` and so on.
    const all = new Proxy(world, {get: (_, name) => name in world ? world[name as string] : (globalThis as Record<PropertyKey, unknown>)[name]})
    world.self = world.globalThis = all
    return {
      world,
      // `with`, so that a name leads to what the script itself has put there meanwhile, as `self.fetch`.
      run: (code: string): unknown => new Function('world', `with (world) { ${code}\nreturn typeof achat === 'undefined' ? undefined : achat }`)(all),
      end: () => {
        ended.abort()
        workers.forEach(worker => worker.terminate())
        timers.forEach(timer => clearTimeout(timer))
        channels.forEach(all => all.forEach(one => one.owner === id && all.delete(one)))
        locks.end(id)
      },
    }
  }

  /** Search in encrypted rooms has a worker of its own, which isn't here: the engine gets no answer from it. */
  const createWorker = (url: URL) => {
    let isOver = false
    const outside = {
      onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null as ((event: {message: string}) => void) | null,
      postMessage: (data: unknown, transfer: Transferable[] = []) => {
        if (!url.pathname.endsWith('/worker.ts')) return transfer.forEach(port => (port as MessagePort).close())
        const copy = structuredClone(data, {transfer})
        setImmediate(() => { if (!isOver) (inside.world.onmessage as (event: {data: unknown}) => void)({data: copy}) })
      },
      terminate: () => {
        isOver = true
        inside.end()
      },
    }
    const inside = createWorld({
      postMessage: (data: unknown, {transfer = []}: {transfer?: Transferable[]} = {}) => {
        const copy = structuredClone(data, {transfer})
        setImmediate(() => { if (!isOver) outside.onmessage?.({data: copy}) })
      },
      close: () => outside.terminate(),
    })
    if (url.pathname.endsWith('/worker.ts')) inside.run(bundles.worker)
    return outside
  }

  return {
    network, indexedDB, localStorage,
    /** The page, freshly loaded. */
    openPage: () => {
      const {document, DOMParser, Node, NodeFilter, Element, HTMLElement} = new Window({url: ORIGIN}) // for the HTML in messages
      const page = createWorld({document, DOMParser, Node, NodeFilter, Element, HTMLElement})
      const achat = page.run(bundles.page) as typeof import('./page.ts')
      const setOnline = (isOnline: boolean) => {
        network.isOnline = isOnline
        ;(page.world.dispatchEvent as EventTarget['dispatchEvent'])(new Event(isOnline ? 'online' : 'offline'))
      }
      return {...achat, setOnline, close: page.end}
    },
  }
}

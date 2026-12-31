// One device with achat on it, without a browser. achat's own code runs unchanged, with the real engine and against a real homeserver: the page's part without its
// screens, and the worker. Each has a world of its own here, with what a browser would give it. What's stored belongs to the device, and stays.
import {Storage, Window} from 'happy-dom'
import {type Bundles, ORIGIN, readEngine} from './bundle.ts'
import {createCaches} from './caches.ts'
import {createLocks} from './locks.ts'
import {noteHere, notingRequests} from './shared.ts'
import {createDatabases, DATABASES, openDatabases} from './storage.ts'

let count = 0
export const createDevice = (bundles: Bundles) => {
  const [device, note] = [++count, noteHere()]
  const [locks, databases, localStorage, sessionStorage] = [createLocks(), createDatabases(), new Storage(), new Storage()]
  const openCaches = createCaches()
  const pages = new Set<{hear(event: string): void}>()
  /** Ends what's under way when the connection goes. */
  let connection: AbortController | null = new AbortController()
  const network = {
    /** Sees each request before it goes out, and may answer it, change it, hold it back or refuse it. */
    between: null as ((request: Request, send: (request: Request) => Promise<Response>) => Promise<Response>) | null,
    setOnline: (isOnline: boolean) => {
      if (isOnline === !!connection) return
      connection?.abort(new TypeError('Failed to fetch'))
      connection = isOnline ? new AbortController() : null
      pages.forEach(page => page.hear(isOnline ? 'online' : 'offline'))
    },
  }

  /** A page or a worker: what its script finds, and `end`, after which nothing of it goes on. */
  const createWorld = (kind: 'Window' | 'WorkerGlobalScope', more: object) => {
    const id = `${device}-${++count}`
    const target = new EventTarget()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const channels = new Set<BroadcastChannel>()
    const workers = new Set<{terminate(): void}>()
    const own = openDatabases(databases)
    const ended = new AbortController()
    const isOver = () => ended.signal.aborted
    /** Nobody there hears of what comes later. */
    const whileOpen = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => { work.then(value => { if (!isOver()) resolve(value) }, error => { if (!isOver()) reject(error) }) })
    const send = async (request: Request) => {
      if (!connection) throw new TypeError('Failed to fetch')
      ended.signal.throwIfAborted() // Node's `fetch` would also reject something that nobody can catch
      const signal = AbortSignal.any([request.signal, connection.signal, ended.signal])
      if (request.url.includes('/sync?')) {
        const {conn_id: connection, extensions} = JSON.parse(await request.clone().text()) as {conn_id?: string; extensions?: {to_device?: {since?: string}}}
        note(`device ${device}`, `asks for ${connection} from ${new URL(request.url).searchParams.get('pos')}, messages since ${extensions?.to_device?.since}`)
      }
      return notingRequests(note, `device ${device}`, async () => {
        const answer = await fetch(request, {signal})
        if (request.url.includes('/sync?')) void answer.clone().json().then((got: {pos?: string; extensions?: {to_device?: {next_batch?: string; events?: unknown[]}}}) => note(`device ${device}`, `got ${got.pos}, messages up to ${got.extensions?.to_device?.next_batch} (${got.extensions?.to_device?.events?.length ?? 'none'})`), () => {})
        return answer
      })(request.url, {method: request.method})
    }
    const ask = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input instanceof Request ? input : new URL(input, ORIGIN), init)
      if (request.url.startsWith(ORIGIN)) return request.url.endsWith('.wasm') ? new Response(readEngine(), {headers: {'content-type': 'application/wasm'}}) : new Response(null, {status: 404})
      if (!network.between) return send(request)
      const answer = await network.between(request, send)
      return answer.url ? answer : Object.defineProperty(answer, 'url', {value: request.url}) // the engine crashes without an address
    }
    const timed = (start: typeof setTimeout | typeof setInterval) => (act: (...given: unknown[]) => void, ms?: number, ...given: unknown[]) => {
      if (isOver()) return
      const timer = start(() => act(...given), ms)
      timers.add(timer)
      return timer
    }
    const forget = (timer: ReturnType<typeof setTimeout>) => {
      timers.delete(timer)
      clearTimeout(timer)
    }
    const world: Record<string, unknown> = {
      ...DATABASES, indexedDB: own.indexedDB,
      navigator: {userAgent: 'Node', language: 'en', locks: locks.forClient(id), get onLine() { return !!connection }},
      location: new URL(ORIGIN),
      caches: openCaches(whileOpen),
      fetch: (...given: Parameters<typeof ask>) => whileOpen(ask(...given)),
      setTimeout: timed(setTimeout), setInterval: timed(setInterval), clearTimeout: forget, clearInterval: forget,
      BroadcastChannel: class extends BroadcastChannel {
        constructor(name: string) {
          super(`${device} ${name}`)
          channels.add(this)
        }
      },
      Worker: class {
        constructor(url: URL) {
          const worker = createWorker(url)
          workers.add(worker)
          return worker
        }
      },
      addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target),
      // Node has these, and no browser does. Only a page has storage of that kind.
      process: undefined, Buffer: undefined, global: undefined, localStorage: undefined, sessionStorage: undefined,
      ...more,
    }
    // What isn't given is as in Node: `performance`, `Response` and so on.
    const all = new Proxy(world, {get: (_, name) => name in world ? world[name as string] : (globalThis as Record<PropertyKey, unknown>)[name]})
    world.self = world.globalThis = all
    world[kind] = class { static [Symbol.hasInstance] = (one: unknown) => one === all } // the engine asks where it is
    return {
      world,
      hear: (event: string) => void target.dispatchEvent(new Event(event)),
      // `with`, so that a name leads to what the script itself has put there meanwhile, as `self.fetch`.
      run: (code: string): unknown => new Function('world', `with (world) { ${code}\nreturn typeof achat === 'undefined' ? undefined : achat }`)(all),
      end: () => {
        ended.abort()
        workers.forEach(worker => worker.terminate())
        timers.forEach(timer => clearTimeout(timer))
        channels.forEach(channel => channel.close())
        own.end()
        locks.end(id)
      },
    }
  }

  /** Search in encrypted rooms has a worker of its own, which isn't here: the engine gets no answer from it. */
  const createWorker = (url: URL) => {
    const isEngine = url.pathname.endsWith('/worker.ts')
    let isOver = false
    const outside = {
      onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null as ((event: {message: string}) => void) | null,
      postMessage: (data: unknown, transfer: Transferable[] = []) => {
        if (!isEngine) return transfer.forEach(port => (port as MessagePort).close())
        const copy = structuredClone(data, {transfer})
        setImmediate(() => { if (!isOver) (inside.world.onmessage as (event: {data: unknown}) => void)({data: copy}) })
      },
      terminate: () => {
        isOver = true
        inside.end()
      },
    }
    const inside = createWorld('WorkerGlobalScope', {
      postMessage: (data: unknown, {transfer = []}: {transfer?: Transferable[]} = {}) => {
        const copy = structuredClone(data, {transfer})
        setImmediate(() => { if (!isOver) outside.onmessage?.({data: copy}) })
      },
      close: () => outside.terminate(),
    })
    if (isEngine) inside.run(bundles.worker)
    return outside
  }

  return {
    /** For what reads them beside achat, as the service worker does. */
    databases,
    network,
    /** What's on the device, for tests that look at it or damage it. */
    databases, localStorage, sessionStorage, caches: openCaches(),
    /** achat's page, freshly loaded. */
    openPage: () => {
      const window = new Window({url: ORIGIN})
      const {document, DOMParser, Node, NodeFilter, Element, HTMLElement} = window // for the HTML in messages
      const page = createWorld('Window', {localStorage, sessionStorage, document, DOMParser, Node, NodeFilter, Element, HTMLElement, history: window.history, matchMedia: window.matchMedia.bind(window)})
      pages.add(page)
      const achat = page.run(bundles.page) as typeof import('./page.ts')
      const close = () => {
        pages.delete(page)
        page.end()
      }
      return {achat, run: page.run, close}
    },
  }
}

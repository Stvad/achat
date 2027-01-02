// One device with achat on it, without a browser. achat's own code runs unchanged, with the real engine and against a real homeserver: the page's part without its
// screens, and the worker. Each has a world of its own here, with what a browser would give it. What's stored belongs to the device, and stays.
import {Storage, Window} from 'happy-dom'
import type {EngineReply} from '../src/engine/messages.ts'
import {notingEngine} from './askedEngine.ts'
import {type Bundles, moduleAt, ORIGIN} from './bundle.ts'
import {createCaches} from './caches.ts'
import {createLocks} from './locks.ts'
import {noteHere, notingRequests} from './shared.ts'
import {createDatabases, DATABASES, openDatabases} from './storage.ts'
import {createUploading} from './uploading.ts'

const scripts = new Map<string, (world: unknown) => unknown>()
/** `with`, so that a name leads to what the script itself has put there meanwhile, as `self.fetch`. */
const scriptOf = (code: string) => {
  const script = scripts.get(code) ?? new Function('world', `with (world) { ${code}\nreturn typeof achat === 'undefined' ? undefined : achat }`) as (world: unknown) => unknown
  scripts.set(code, script)
  return script
}

let count = 0
export const createDevice = (bundles: Bundles) => {
  const [device, note] = [++count, noteHere()]
  const [locks, databases, localStorage, sessionStorage] = [createLocks(), createDatabases(), new Storage(), new Storage()]
  const openCaches = createCaches()
  const pages = new Set<{hear(event: string): void}>()
  /** Resolves with the first news about keys since achat was opened there. */
  let heard = Promise.withResolvers<void>()
  let ahead = 0
  /** What time it is for achat's page. */
  const Clock = class extends Date {
    constructor(...given: unknown[]) {
      super(...(given.length ? given : [Date.now() + ahead]) as [number])
    }
    static override now() {
      return Date.now() + ahead
    }
  }
  /** How many of the next ones don't load, as when the connection goes. */
  const searchWorkers = {failing: 0, areSilent: false}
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
    const timers = new Map<ReturnType<typeof setTimeout>, {act: () => void; at: number} | null>()
    const channels = new Set<BroadcastChannel>()
    const workers = new Set<{terminate(): void}>()
    const own = openDatabases(databases)
    const ended = new AbortController()
    const isOver = () => ended.signal.aborted
    /** Nobody there hears of what comes later. */
    const whileOpen = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => { work.then(value => { if (!isOver()) resolve(value) }, error => { if (!isOver()) reject(error) }) })
    /** Node forgets a request that nobody holds, and with it the signal to end it. */
    const underWay = new Set<Request>()
    const ask = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input instanceof Request ? input : new URL(input, ORIGIN), init)
      if (request.url.startsWith(ORIGIN)) return request.url.endsWith('.wasm') ? Object.defineProperty(new Response(''), 'url', {value: request.url}) : new Response(null, {status: 404})
      if (!connection) throw new TypeError('Failed to fetch')
      const mine = input instanceof Request ? [input, request] : [request]
      mine.forEach(one => underWay.add(one))
      // Also for one that's held back until there's another connection.
      const over = AbortSignal.any([request.signal, connection.signal, ended.signal])
      const broken = Promise.withResolvers<never>()
      const breakOff = () => broken.reject(over.reason as Error)
      over.addEventListener('abort', breakOff)
      const {method, url} = request
      let held: ReturnType<typeof setTimeout> | undefined
      /** For what a test does between achat and the server. */
      const sayIfHeld = (what: string) => { held = setTimeout(() => note(`device ${device}`, `held back for a second by now: ${what}${method} ${new URL(url).pathname}`), 1000) }
      sayIfHeld('')
      const send = async (asked: Request) => {
        clearTimeout(held)
        const isSync = new URL(asked.url).pathname.endsWith('/sync')
        if (isSync) {
          const {conn_id: list, extensions} = JSON.parse(await asked.clone().text() || '{}') as {conn_id?: string; extensions?: {to_device?: {since?: string}}}
          note(`device ${device}`, `asks for ${list} from ${new URL(asked.url).searchParams.get('pos')}, messages since ${extensions?.to_device?.since}`)
        }
        over.throwIfAborted() // Node's `fetch` would also reject something that nobody can catch
        const answered = await notingRequests(note, `device ${device}`, async () => {
          const answer = await fetch(asked, {signal: over})
          if (isSync) void answer.clone().json().then((got: {pos?: string; extensions?: {to_device?: {next_batch?: string; events?: unknown[]}}}) => {
            const messages = got.extensions?.to_device
            note(`device ${device}`, `got ${got.pos}, messages up to ${messages?.next_batch} (${messages?.events?.length ?? 'none'})`)
            if (messages) heard.resolve()
          }, () => {})
          return answer
        })(asked.url, {method: asked.method})
        clearTimeout(held) // a test can send it again
        if (underWay.has(request)) sayIfHeld('the answer to ')
        return answered
      }
      try {
        over.throwIfAborted()
        const answer = await Promise.race([network.between ? network.between(request, send) : send(request), broken.promise])
        return answer.url ? answer : Object.defineProperty(answer, 'url', {value: request.url}) // one that a test made, and the engine crashes without an address
      } finally {
        over.removeEventListener('abort', breakOff) // Node keeps a signal that somebody listens to, and with it this whole world
        clearTimeout(held)
        mine.forEach(one => underWay.delete(one))
      }
    }
    const timed = (start: typeof setTimeout | typeof setInterval) => (act: (...given: unknown[]) => void, ms = 0, ...given: unknown[]) => {
      if (isOver()) return
      const once = start === setTimeout
      const timer = start(() => {
        if (once) timers.delete(timer)
        act(...given)
      }, ms)
      timers.set(timer, once ? {act: () => act(...given), at: Date.now() + ms} : null)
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
      fetch: (...given: Parameters<typeof ask>) => whileOpen(ask(...given)), XMLHttpRequest: createUploading(request => whileOpen(ask(request))),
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
      // Takes the engine by its address, already compiled. That's why `ask` answers with an empty file: reading 25 MB each time would be most of a start.
      WebAssembly: Object.create(WebAssembly, {instantiateStreaming: {value: async ({url}: Response, imports: WebAssembly.Imports) => {
        const module = await moduleAt(url)
        return {module, instance: await WebAssembly.instantiate(module, imports)}
      }}}) as typeof WebAssembly,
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
      /** Whatever waits here for no longer than that comes now. */
      skip: (ms: number) => [...timers].forEach(([timer, one]) => { // not those that are set by this
        if (!one || !timers.has(timer) || one.at > Date.now() + ms) return
        forget(timer)
        one.act()
      }),
      run: (code: string) => scriptOf(code)(all),
      end: () => {
        ended.abort()
        workers.forEach(worker => worker.terminate())
        timers.forEach((_, timer) => clearTimeout(timer))
        channels.forEach(channel => channel.close())
        own.end()
        locks.end(id)
      },
    }
  }

  /** The engine's, or the one with its search index, which is only in memory here. */
  const createWorker = (url: URL) => {
    let isOver = false
    const name = `device ${device}, engine ${++count}`
    const noting = notingEngine(text => { if (!isOver) note(name, text) })
    /** Its ends of channels to other workers. Left open, answers would still come from there. */
    const ports = new Set<MessagePort>()
    const outside = {
      onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null as ((event: {message: string; preventDefault?: () => void}) => void) | null,
      postMessage: (data: unknown, transfer: Transferable[] = []) => {
        const copy: unknown = structuredClone(data, {transfer})
        const {port} = copy as {port?: MessagePort}
        if (port) ports.add(port)
        else if (!isOver) noting.asked(copy as Parameters<typeof noting.asked>[0])
        setImmediate(() => { if (!isOver) (inside.world.onmessage as (event: {data: unknown}) => void)({data: copy}) })
      },
      terminate: () => {
        isOver = true
        noting.end()
        ports.forEach(port => port.close())
        inside.end()
      },
    }
    const inside = createWorld('WorkerGlobalScope', {
      postMessage: (data: unknown, {transfer = []}: {transfer?: Transferable[]} = {}) => {
        const copy = structuredClone(data, {transfer})
        noting.told(copy as EngineReply)
        setImmediate(() => { if (!isOver) outside.onmessage?.({data: copy}) })
      },
      close: () => outside.terminate(),
    })
    const isForSearch = url.pathname.endsWith('/searchWorker.ts')
    if (isForSearch && searchWorkers.failing > 0) {
      searchWorkers.failing--
      setImmediate(() => outside.onerror?.({message: 'It doesn’t load', preventDefault: () => {}}))
    } else if (isForSearch && searchWorkers.areSilent) inside.world.onmessage = () => {}
    else inside.run(isForSearch ? bundles.searchWorker : bundles.worker)
    return outside
  }

  return {
    network, searchWorkers,
    /** From then on achat hears of what others do, such as adding a device. */
    untilItHears: () => heard.promise,
    /** Puts the page's clock on, as if so much time had passed. Timers don't go off sooner, and the engine has a clock of its own. */
    putClockOn: (ms: number) => { ahead += ms },
    /** What's on the device, for tests that look at it or damage it, and for what reads it beside achat, as the service worker does. */
    databases, localStorage, sessionStorage, caches: openCaches(),
    /** achat's page, freshly loaded. */
    openPage: () => {
      heard = Promise.withResolvers()
      const window = new Window({url: ORIGIN})
      const {document, DOMParser, Node, NodeFilter, Element, HTMLElement} = window // for the HTML in messages
      const page = createWorld('Window', {Date: Clock, localStorage, sessionStorage, document, DOMParser, Node, NodeFilter, Element, HTMLElement, history: window.history, matchMedia: window.matchMedia.bind(window)})
      pages.add(page)
      const achat = page.run(bundles.page) as typeof import('./page.ts')
      const close = () => {
        pages.delete(page)
        page.end()
      }
      return {achat, run: page.run, close, skip: page.skip}
    },
  }
}

import {vi} from 'vitest'

// A browser with several tabs that share its storage, for tests of what they do to each other. One
// thing happens at a time and the test picks which, so every order can be tried and repeated. All of
// a tab's code runs inside `Browser.act` for that tab, which is how the globals know who is asking.

const flush = (wait => () => new Promise<void>(resolve => wait(resolve)))(setImmediate)

/** What runs code: a page or a worker of one. Neither does anything while the page is frozen. */
export interface Runner {
  page: Page
  ended: boolean
}

export class Page implements Runner {
  readonly page = this
  constructor(readonly id: number) {}

  get frozen() { return this.asleep }
  set frozen(frozen: boolean) {
    this.asleep = frozen
    this.slept ||= frozen
  }
  ended = false
  /** Whether it was frozen since it got the lock. */
  slept = false
  private asleep = false
}

interface Task {
  /** Null for the browser itself, which goes on while pages are frozen or closed. */
  runner: Runner | null
  run(): void
  /** Set for a timer. */
  at?: number
  /** Messages and the like, which arrive before anything that takes time. */
  prompt?: boolean
}

interface Lock {
  page: Page
  mode: 'waiting' | 'held'
  /** Tells the page it no longer has the lock, or won't get it. */
  refuse(): void
  grant(): void
}

interface StoreRequest {
  runner: Runner
  kind: 'open' | 'delete'
  done(error?: Error): void
}

interface Store {
  content: unknown
  openedBy: Set<Runner>
  line: StoreRequest[]
  busy: boolean
}

interface Channel {
  page: Page
  onmessage: ((event: {data: unknown}) => void) | null
}

/** How much fits into localStorage. Outside of any browser, because happy-dom keeps the first `setItem` it's given. */
let room = Infinity
const used = () => Object.entries(localStorage).reduce((sum, [key, value]) => sum + key.length + String(value).length, 0)

const abortError = () => new DOMException('The request was aborted.', 'AbortError')

export class Browser {
  now = 0
  current: Page | null = null
  /** Deletions that will fail, as Safari's do now and then. */
  failures = 0
  /** A long text that isn't sent yet takes what room there was in localStorage. */
  fill(): void {
    if (room < Infinity) return
    localStorage.setItem('achat.draft @ann:x text !a', 'long'.repeat(100))
    room = used()
  }
  readonly pages: Page[] = []
  readonly stores = new Map<string, Store>()
  private tasks: Task[] = []
  /** Takes away what its tabs listen for on their windows and documents, which are all one here. */
  private readonly leaving: (() => void)[] = []
  private locks: Lock[] = []
  private channels: Channel[] = []
  private over = false
  private opened = 0

  constructor(
    /** Runs what a tab does. */
    private readonly act: (work: () => Promise<void>) => Promise<void>,
    private readonly on: {
      reload(page: Page): void
      deleted(name: string, content: unknown): void
      confirm(page: Page, question: string): boolean
      /** The lock was taken from a page that wasn't frozen since it has it. */
      robbedAwake(page: Page): void
    },
  ) {}

  // What a test does.

  open(): Page {
    const page = new Page(++this.opened)
    this.pages.push(page)
    return page
  }

  close(page: Page): void {
    page.ended = true
    this.pages.splice(this.pages.indexOf(page), 1)
    this.channels = this.channels.filter(channel => channel.page !== page)
    const held = this.locks.some(lock => lock.page === page && lock.mode === 'held')
    this.locks = this.locks.filter(lock => lock.page !== page)
    if (held) this.passOnLock()
    this.stores.forEach(({openedBy}, name) => {
      openedBy.forEach(runner => runner.page === page && openedBy.delete(runner))
      this.serve(name)
    })
  }

  /** Runs `work` as code of `page`, and whatever follows from it without waiting for anything. */
  async as(page: Page | null, work: () => void): Promise<void> {
    this.current = page
    await this.act(async () => {
      work()
      await flush()
    })
    await this.act(flush)
    this.current = null
  }

  /** Whether `page` has heard everything that was said to it. */
  isUpToDate(page: Page): boolean {
    return !this.tasks.some(task => task.prompt && task.runner?.page === page)
  }

  /** Does one of the things that can happen next, letting time pass if that's all there is. False if nothing can. */
  async step(pick: number): Promise<boolean> {
    this.tasks = this.tasks.filter(({runner}) => !runner || (!runner.ended && !runner.page.ended))
    const possible = this.tasks.filter(({runner}) => !runner?.page.frozen)
    // Each runner hears what was said to it in order.
    const prompt = possible.filter((task, i) => task.prompt && !possible.slice(0, i).some(earlier => earlier.prompt && earlier.runner === task.runner))
    const timers = possible.filter(({at}) => at !== undefined).sort((a, b) => a.at! - b.at!)
    const choices = prompt.length ? prompt : [...possible.filter(({at}) => at === undefined), ...timers.slice(0, 1)]
    if (!choices.length) return false
    const task = choices[pick % choices.length]
    this.tasks.splice(this.tasks.indexOf(task), 1)
    this.now = Math.max(this.now, task.at ?? 0)
    await this.as(task.runner?.page ?? null, task.run)
    return true
  }

  /** Nothing that still wants to run gets to. */
  end(): void {
    // A tab that closes takes these along. Here they would keep all of this in memory, and hours of cases don't fit.
    this.leaving.splice(0).forEach(leave => leave())
    this.over = true
    this.tasks = []
  }

  later(runner: Runner | null, run: () => void, prompt = false): void {
    if (!this.over) this.tasks.push({runner, run, prompt})
  }

  holdsLock(page: Page): boolean {
    return this.locks.some(lock => lock.page === page && lock.mode === 'held')
  }

  // Storage, as workers use it. Pages only list and delete.

  private store(name: string): Store {
    if (!this.stores.has(name)) this.stores.set(name, {content: undefined, openedBy: new Set(), line: [], busy: false})
    return this.stores.get(name)!
  }

  /** Has to wait for deletions asked for earlier. */
  openStore(runner: Runner, name: string, done: (store: Store) => void): void {
    const store = this.store(name)
    store.line.push({runner, kind: 'open', done: () => {
      store.openedBy.add(runner)
      this.later(runner, () => done(store))
    }})
    this.serve(name)
  }

  closeStore(runner: Runner, name: string): void {
    this.stores.get(name)?.openedBy.delete(runner)
    this.serve(name)
  }

  private serve(name: string): void {
    const store = this.store(name)
    const [next] = store.line
    if (!next || store.busy) return
    if (next.kind === 'open') {
      store.line.shift()
      if (!next.runner.ended && !next.runner.page.ended) next.done()
      return this.serve(name)
    }
    if (store.openedBy.size) return
    store.busy = true
    this.later(null, () => {
      store.busy = false
      store.line.shift()
      const failed = this.failures > 0
      if (failed) this.failures--
      else {
        if (store.content !== undefined) this.on.deleted(name, store.content)
        store.content = undefined
      }
      this.later(next.runner, () => next.done(failed ? new Error('internal error') : undefined), true)
      this.serve(name)
    })
  }

  // The tab lock.

  private passOnLock(): void {
    if (this.locks.some(({mode}) => mode === 'held')) return
    const next = this.locks.find(({mode}) => mode === 'waiting')
    if (!next) return
    next.mode = 'held'
    next.page.slept = next.page.frozen
    this.later(next.page, next.grant, true)
  }

  private drop(lock: Lock): boolean {
    const at = this.locks.indexOf(lock)
    if (at >= 0) this.locks.splice(at, 1)
    return at >= 0
  }

  private requestLock(options: {signal?: AbortSignal; steal?: boolean}, callback: () => Promise<void>): Promise<void> {
    const page = this.current!
    return new Promise((resolve, reject) => {
      const lock: Lock = {
        page, mode: 'waiting',
        refuse: () => reject(abortError()),
        grant: () => {
          if (!this.locks.includes(lock)) return
          void callback().then(value => {
            if (!this.drop(lock)) return // stolen meanwhile
            resolve(value)
            this.passOnLock()
          })
        },
      }
      if (options.steal) {
        for (const held of this.locks.filter(({mode}) => mode === 'held')) {
          this.drop(held)
          if (!held.page.slept) this.on.robbedAwake(held.page)
          this.later(held.page, held.refuse, true)
        }
        this.locks.unshift(lock)
      } else this.locks.push(lock)
      options.signal?.addEventListener('abort', () => {
        if (lock.mode === 'waiting' && this.drop(lock)) lock.refuse()
      })
      this.passOnLock()
    })
  }

  /** Puts all of this in place of the real thing. `vi.unstubAllGlobals` takes it away again. */
  install(): void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const browser = this
    room = Infinity
    localStorage.clear()
    const {setItem} = Storage.prototype
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, ...given) {
      const [key, value] = given
      if (used() - (localStorage.getItem(key)?.length ?? -key.length) + value.length > room) throw new DOMException('It is full.', 'QuotaExceededError')
      setItem.apply(this, given)
    })
    vi.spyOn(Date, 'now').mockImplementation(() => browser.now)
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => {
      const task: Task = {runner: browser.current, run, at: browser.now + ms}
      if (!browser.over) browser.tasks.push(task)
      return task
    })
    vi.stubGlobal('clearTimeout', (task: Task) => { browser.tasks = browser.tasks.filter(other => other !== task) })
    const listen = addEventListener
    vi.stubGlobal('addEventListener', (...given: Parameters<typeof listen>) => {
      browser.leaving.push(() => removeEventListener(...given))
      listen(...given)
    })
    const listenToPage = document.addEventListener.bind(document)
    vi.spyOn(document, 'addEventListener').mockImplementation((...given: Parameters<typeof listenToPage>) => {
      browser.leaving.push(() => document.removeEventListener(...given))
      listenToPage(...given)
    })
    vi.stubGlobal('confirm', (question: string) => browser.on.confirm(browser.current!, question))
    vi.stubGlobal('location', {hash: '', replace: () => {}, reload: () => browser.on.reload(browser.current!), toString: () => 'https://achat.example/'})
    vi.stubGlobal('navigator', {locks: {
      query: () => new Promise(resolve => {
        // True when it's asked. The page may hear it much later.
        const held = browser.locks.filter(({mode}) => mode === 'held').map(({page}) => ({name: 'achat-client', clientId: String(page.id)}))
        browser.later(browser.current, () => resolve({held}), true)
      }),
      request: (_name: string, options: {signal?: AbortSignal; steal?: boolean}, callback: () => Promise<void>) => browser.requestLock(options, callback),
    }})
    vi.stubGlobal('BroadcastChannel', class implements Channel {
      page = browser.current!
      onmessage: Channel['onmessage'] = null
      constructor() { browser.channels.push(this) }
      close() { browser.channels = browser.channels.filter(other => other !== this) }
      postMessage(data: unknown) {
        for (const channel of browser.channels) {
          if (channel !== this) browser.later(channel.page, () => browser.channels.includes(channel) && channel.onmessage?.({data}), true)
        }
      }
    })
    vi.stubGlobal('indexedDB', {
      databases: () => new Promise(resolve => {
        const page = browser.current!
        browser.later(null, () => {
          const names = [...browser.stores].flatMap(([name, {content}]) => (content === undefined ? [] : {name}))
          browser.later(page, () => resolve(names), true)
        })
      }),
      deleteDatabase: (name: string) => {
        const request: {onsuccess?(): void; onerror?(): void; error?: Error} = {}
        browser.store(name).line.push({runner: browser.current!, kind: 'delete', done: error => {
          request.error = error
          if (error) request.onerror?.()
          else request.onsuccess?.()
        }})
        browser.serve(name)
        return request
      },
    })
  }
}

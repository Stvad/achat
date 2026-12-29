import {AsyncLocalStorage} from 'node:async_hooks'
import {IDBDatabase, IDBFactory, IDBObjectStore} from 'fake-indexeddb'
import fc from 'fast-check'
import {afterEach, expect, it, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createSavedSession} from './savedSession'

// The login on a device whose storage fails, is slow, or never answers, as Safari's does now and then.

/** What becomes of one try to use the storage. `untold`: it worked, but the browser never says so. */
const TROUBLES = ['the open fails', 'the open hangs', 'undone', 'stuck', 'slow', 'untold'] as const
type Trouble = typeof TROUBLES[number]

/** The engine is told by then whether its login is saved. */
const TOLD_MS = 10_000
/** How long the storage may have worked again before the login is saved. */
const SOON_MS = 20_000

/** One that says which it is. */
const login = (which: number) => new TextEncoder().encode(JSON.stringify({which}))
const whichIn = (bytes: Uint8Array | null | undefined) => (bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as {which: number}).which : null)

const createDevice = () => {
  let now = 0
  let timers: {at: number; run: () => void}[] = []
  vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => {
    const timer = {at: now + ms, run}
    timers.push(timer)
    return timer
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('clearTimeout', (timer: unknown) => { timers = timers.filter(other => other !== timer) })
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)) }
  const pass = async (ms: number) => {
    const end = now + ms
    for (;;) {
      await settle()
      const next = timers.filter(({at}) => at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      now = next.at
      timers = timers.filter(timer => timer !== next)
      next.run()
    }
    now = end
    await settle()
  }

  const wrong: string[] = []
  /** Each login or deletion that was asked for. A login is its place in this list. */
  const changes: ('login' | 'deletion')[] = []
  /** The newest change that is on disk. */
  let saved = -1
  /** Which change the code that runs belongs to. */
  const asking = new AsyncLocalStorage<number>()
  const [begun, written] = [new Map<IDBTransaction, number | undefined>(), new Map<IDBTransaction, number>()]
  const storage = {
    /** What happens to the next tries. After these it works. */
    troubles: [] as Trouble[],
    late: [] as (() => void)[],
    slowMs: 4000,
  }

  const factory = new IDBFactory()
  const open = (name: string, version: number) => {
    const trouble = storage.troubles[0]
    if (trouble !== 'the open fails' && trouble !== 'the open hangs') return factory.open(name, version)
    storage.troubles.shift()
    const request: {result?: IDBDatabase; error?: Error; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void} = {}
    if (trouble === 'the open fails') setImmediate(() => Object.assign(request, {error: new Error('It failed.')}).onerror?.())
    else storage.late.push(() => {
      const real = factory.open(name, version)
      real.onupgradeneeded = () => Object.assign(request, {result: real.result}).onupgradeneeded?.()
      real.onsuccess = () => Object.assign(request, {result: real.result}).onsuccess?.()
    })
    return request
  }
  vi.stubGlobal('indexedDB', {open})

  const begin = IDBDatabase.prototype.transaction
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...given: Parameters<typeof begin>) {
    const transaction = begin.apply(this, given)
    begun.set(transaction, asking.getStore())
    transaction.addEventListener('complete', () => {
      const change = written.get(transaction)
      if (change === undefined) return
      if (change < saved) wrong.push('An older one took the place of a newer one')
      saved = change
    })
    const trouble = storage.troubles.shift()
    if (trouble === 'untold') Object.defineProperty(transaction, 'oncomplete', {set: () => {}})
    if (trouble === 'undone') setImmediate(() => transaction.abort())
    if (trouble === 'stuck' || trouble === 'slow') {
      const store = transaction.objectStore('session')
      let over = false
      const end = () => { over = true }
      transaction.addEventListener('abort', end)
      if (trouble === 'slow') setTimeout(end, storage.slowMs)
      // It stays open as long as it's asked for something.
      const goOn = () => { if (!over) read.call(store, 'nothing').onsuccess = goOn }
      goOn()
    }
    return transaction
  } as typeof begin)
  const read = IDBObjectStore.prototype.get
  for (const kind of ['put', 'delete'] as const) {
    const write = IDBObjectStore.prototype[kind] as (...given: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, kind).mockImplementation(function (this: IDBObjectStore, ...given: unknown[]) {
      written.set(this.transaction, begun.get(this.transaction)!)
      return write.apply(this, given)
    } as never)
  }

  /** Whether another engine took the place of this one. */
  const place = {taken: false}
  const session = createSavedSession(async () => !place.taken)
  const inTime = <T,>(answer: Promise<T>, check: (value: T) => void) => {
    const asked = now
    const told = () => { if (now - asked > TOLD_MS) wrong.push('It took too long to say whether it worked') }
    answer.then(value => { told(); check(value) }, told)
  }
  const ask = (change: 'login' | 'deletion') => {
    const which = changes.push(change) - 1
    const result = {saved: false}
    const bytes = login(which)
    inTime(asking.run(which, () => (change === 'login' ? session.save(bytes) : session.clear())), () => {
      result.saved = true
      if (saved < which) wrong.push('It was said to be saved, and wasn’t')
    })
    bytes.fill(255) // the engine uses its memory again
    return result
  }
  const onDisk = () => (changes[saved] === 'login' ? saved : null)
  return {
    pass, storage, place, wrong, ask, session,
    login: () => ask('login'),
    /** As when achat starts: what it finds. */
    load: async () => {
      let isDone = false
      void session.load().then(found => {
        isDone = true
        if (whichIn(found) !== onDisk()) wrong.push('It found something other than what is saved')
      })
      // The engine does nothing else with it meanwhile. The storage works again at some time.
      for (let i = 0; i < 40 && !isDone; i++) await pass(3000 * 2 ** i)
      if (!isDone) wrong.push('It never found out what is saved')
    },
    stop: () => {
      const ending = {ended: false}
      session.settled().then(() => {
        ending.ended = true
        if (saved !== changes.length - 1) wrong.push('The engine ended with a login that wasn’t saved')
      }, () => wrong.push('The engine ended because a login wasn’t saved'))
      return ending
    },
    isSaved: () => saved === changes.length - 1,
    newest: () => (changes.at(-1) === 'login' ? changes.length - 1 : null),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const step = fc.oneof(
  {weight: 5, arbitrary: fc.constant({kind: 'login' as const})},
  {weight: 1, arbitrary: fc.constant({kind: 'deletion' as const})},
  {weight: 1, arbitrary: fc.constant({kind: 'load' as const})},
  {weight: 1, arbitrary: fc.constant({kind: 'stop' as const})},
  {weight: 1, arbitrary: fc.constant({kind: 'late answers' as const})},
  {weight: 5, arbitrary: fc.record({kind: fc.constant('wait' as const), ms: fc.constantFrom(0, 50, 1000, 5000, 15_000)})},
)

fuzz('has the newest login on disk soon after storage works again, and never says so before', 40, fc.asyncProperty(
  fc.array(step, {maxLength: 20, size: 'max'}), fc.array(fc.constantFrom(...TROUBLES), {maxLength: 25, size: 'max'}), fc.boolean(),
  async (steps, troubles, oneMore) => {
    const device = createDevice()
    device.storage.troubles = [...troubles]
    try {
      const answerLate = () => device.storage.late.splice(0).forEach(answer => answer())
      const endings: {ended: boolean}[] = []
      for (const each of steps) {
        if (each.kind === 'wait') await device.pass(each.ms)
        else if (each.kind === 'late answers') answerLate()
        else if (each.kind === 'load') await device.load()
        else if (each.kind === 'stop') endings.push(device.stop())
        else device.ask(each.kind)
      }
      device.storage.troubles = []
      if (oneMore) {
        const last = device.login()
        await device.pass(100)
        expect(last.saved, 'the next login is saved at once').toBe(true)
      }
      await device.pass(SOON_MS)
      expect(device.isSaved(), 'the newest login is saved').toBe(true)
      expect(endings.every(({ended}) => ended), 'the engine can end').toBe(true)
      answerLate()
      await device.pass(1000)
      expect(device.isSaved(), 'and stays').toBe(true)
      expect(whichIn(await device.session.load())).toBe(device.newest())
      expect(device.wrong).toEqual([])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }))

it('saves a login after all when the storage fails once', async () => {
  const device = createDevice()
  device.storage.troubles = ['undone']
  const asked = device.login()
  await device.pass(1000)
  expect(asked.saved).toBe(true)
  expect(device.wrong).toEqual([])
})

it('saves the next login although the browser never answers about the one before', async () => {
  const device = createDevice()
  device.storage.troubles = ['stuck']
  device.login()
  await device.pass(100)
  const next = device.login()
  await device.pass(100)
  expect(next.saved).toBe(true)
  expect(device.wrong).toEqual([])
})

it('says after a while that a login isn’t saved, and saves it once the storage works, minutes later', async () => {
  const device = createDevice()
  device.storage.troubles = Array.from({length: 200}, () => 'the open fails' as const)
  const told = device.session.save(login(7)).then(() => 'saved', () => 'not saved')
  await device.pass(TOLD_MS)
  expect(await Promise.race([told, 'nothing'])).toBe('not saved')
  await device.pass(300_000)
  device.storage.troubles = []
  await device.pass(SOON_MS)
  expect(whichIn(await device.session.load())).toBe(7)
})

it('doesn’t end the engine while a login isn’t saved yet', async () => {
  const device = createDevice()
  device.storage.troubles = ['the open hangs', 'the open fails']
  device.login()
  const ending = device.stop()
  await device.pass(1000)
  expect(ending.ended).toBe(false)
  await device.pass(SOON_MS)
  expect(ending.ended).toBe(true)
  expect(device.wrong).toEqual([])
})

it('doesn’t bring back a deleted login when the browser answers late', async () => {
  const device = createDevice()
  device.storage.troubles = ['the open hangs']
  device.login()
  await device.pass(100)
  device.ask('deletion')
  await device.pass(100)
  device.storage.late.forEach(answer => answer())
  await device.pass(SOON_MS)
  expect(await device.session.load()).toBeNull()
  expect(device.wrong).toEqual([])
})

it('doesn’t save a login any more once another engine took its place', async () => {
  const device = createDevice()
  device.storage.troubles = ['the open fails', 'the open hangs']
  device.login()
  await device.pass(1000)
  device.place.taken = true
  device.storage.late.forEach(answer => answer())
  await device.pass(SOON_MS)
  device.place.taken = false
  expect(await device.session.load()).toBeNull()
})

it('saves a login on storage that is only slow', async () => {
  const device = createDevice()
  device.storage.troubles = Array.from({length: 20}, () => 'slow' as const)
  const asked = device.login()
  await device.pass(TOLD_MS)
  expect(asked.saved).toBe(true)
  expect(device.wrong).toEqual([])
})

it('reads a login from storage that takes half a minute for it', async () => {
  const device = createDevice()
  device.login()
  await device.pass(1000)
  device.storage.slowMs = 30_000
  device.storage.troubles = Array.from({length: 20}, () => 'slow' as const)
  const read = device.session.load()
  await device.pass(120_000)
  expect(whichIn(await Promise.race([read, undefined]))).toBe(0)
})

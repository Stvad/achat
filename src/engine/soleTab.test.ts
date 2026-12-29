import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {claimTab as claim, replaceWorker, untilLoginIsFree, type Claim} from './soleTab'

/** The browser's lock, as every tab sees it. `page` is whose turn it is to do something. */
const setUp = () => {
  let held: {name: string; page: string; refuse(error: Error): void} | null = null
  const line: (() => void)[] = []
  const stub = {page: 'a', free: () => held === null, steals: 0}
  const take = (name: string, page: string, hold: () => Promise<void>, resolve: () => void, refuse: (error: Error) => void) => {
    const mine = held = {name, page, refuse}
    void hold().then(() => {
      if (held !== mine) return
      held = null
      resolve()
      line.shift()?.()
    })
  }
  vi.stubGlobal('navigator', {locks: {
    query: async () => ({held: held ? [{name: held.name, clientId: held.page}] : []}),
    request: (name: string, {signal, steal}: {signal?: AbortSignal; steal?: boolean}, hold: () => Promise<void>) => new Promise<void>((resolve, refuse) => {
      const {page} = stub
      const act = () => take(name, page, hold, resolve, refuse)
      if (steal) {
        stub.steals++
        held?.refuse(new DOMException('stolen', 'AbortError'))
        act()
      } else if (!held) act()
      else {
        line.push(act)
        signal?.addEventListener('abort', () => {
          line.splice(line.indexOf(act), 1)
          refuse(new DOMException('gave up', 'AbortError'))
        })
      }
    }),
  }})
  return stub
}
const claimed: Claim[] = []
const claimTab: typeof claim = async onTakenOver => {
  const mine = await claim(onTakenOver)
  claimed.push(mine)
  return mine
}
beforeEach(() => void vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']}))
afterEach(() => {
  claimed.splice(0).forEach(({release}) => release()) // or the next test's tabs would hear it
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
/** Lets time pass in steps, so that messages between tabs arrive in between. */
const pass = async (ms: number) => {
  for (let at = 0; at < ms; at += 500) {
    await vi.advanceTimersByTimeAsync(500)
    await new Promise(resolve => setImmediate(resolve))
  }
}

it('gives the claim up only after the engine has ended', async () => {
  const locks = setUp()
  const ended = Promise.withResolvers<void>()
  await claimTab(() => ended.promise)
  const next = claimTab(async () => {})
  await pass(1000)
  expect(locks.free()).toBe(false)
  ended.resolve()
  expect(await next).toBeDefined()
})

it('knows that a claim it gave up isn’t held, also when the same tab claims again', async () => {
  setUp()
  const first = await claimTab(async () => {})
  first.release()
  const second = await claimTab(async () => {})
  expect(await first.isHeld()).toBe(false)
  expect(await second.isHeld()).toBe(true)
})

it('never takes the claim from a tab that is awake, however long its engine takes to end', async () => {
  const locks = setUp()
  const ended = Promise.withResolvers<void>()
  const onTakenOver = vi.fn(() => ended.promise)
  await claimTab(onTakenOver)
  const next = claimTab(async () => {})
  await pass(20_000)
  expect(locks.steals).toBe(0)
  ended.resolve()
  await next
  expect(onTakenOver).toHaveBeenCalledExactlyOnceWith(false)
})

it('asks again when the claim went to another tab that was waiting too', async () => {
  const locks = setUp()
  const claims = [await claimTab(async () => {})]
  const taken: string[] = []
  const waiting = ['b', 'c'].map(name => claimTab(async () => void taken.push(name)).then(claim => claims.push(claim)))
  await pass(9000)
  await Promise.all(waiting)
  expect([taken, locks.steals]).toEqual([['b'], 0])
})

it('takes the claim from a frozen tab, which hears that it’s too late and knows it no longer has it', async () => {
  const locks = setUp()
  const onTakenOver = vi.fn(async () => {})
  // Frozen: messages don't reach it.
  const channels = vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {})
  const frozen = await claimTab(onTakenOver)
  expect(await frozen.isHeld()).toBe(true)
  locks.page = 'b'
  const next = claimTab(async () => {})
  await pass(6000)
  expect(locks.steals).toBe(0)
  await pass(2000)
  expect(await (await next).isHeld()).toBe(true)
  expect(onTakenOver).toHaveBeenCalledExactlyOnceWith(true)
  expect(await frozen.isHeld()).toBe(false)
  channels.mockRestore()

  // Awake again, it doesn't answer for the tab that has the claim now.
  const answers = vi.fn()
  const other = new BroadcastChannel('achat-client')
  other.onmessage = ({data}) => answers(data)
  await pass(500)
  answers.mockClear()
  other.postMessage('hand over')
  await pass(500)
  expect(answers.mock.calls).toEqual([['alive']])
  other.close()
})

it('takes the claim from a tab that says it’s handing over, but never does', async () => {
  const locks = setUp()
  await claimTab(() => new Promise(() => {}))
  const next = claimTab(async () => {})
  await pass(30_000)
  expect(locks.steals).toBe(0)
  await pass(10_000)
  expect(await next).toBeDefined()
})

it('doesn’t trust an old answer about who has the claim', async () => {
  const locks = setUp()
  const mine = await claimTab(async () => {})
  const {query} = navigator.locks
  // Asked while this tab had it, heard after it was frozen and another one took over.
  navigator.locks.query = async () => {
    const answer = await query()
    navigator.locks.query = query
    vi.setSystemTime(Date.now() + 10_000)
    locks.page = 'b'
    void navigator.locks.request('achat-client', {steal: true}, () => new Promise(() => {}))
    return answer
  }
  expect(await mine.isHeld()).toBe(false)
})

it('ends the worker before it, even while that one’s page can do nothing', async () => {
  const browser = setUp()
  const replaced = vi.fn()
  const isPlaced = await replaceWorker(replaced)
  expect(await isPlaced()).toBe(true)
  expect(replaced).not.toHaveBeenCalled()
  browser.page = 'b'
  await replaceWorker(() => {})
  expect(await isPlaced(), 'also before it hears of it').toBe(false)
  await vi.waitFor(() => expect(replaced).toHaveBeenCalledOnce())
})

it.each(['fails', 'never answers', 'names nobody', 'answers late, but nobody took its place'])('doesn’t take it for replaced when the browser can’t say: it %s', async how => {
  vi.useFakeTimers()
  const browser = setUp()
  const real = navigator.locks.query
  let isBroken = how !== 'answers late, but nobody took its place'
  navigator.locks.query = () => {
    if (!isBroken) return real()
    if (how === 'names nobody') return Promise.resolve({held: []})
    return how === 'fails' ? Promise.reject(new Error('no locks')) : new Promise(() => {})
  }
  const isPlaced = await replaceWorker(() => {})
  const asked = isPlaced()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await asked).toBe(true)
  // It can say later, and then that counts.
  isBroken = false
  browser.page = 'b'
  await replaceWorker(() => {})
  const again = isPlaced()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await again).toBe(how === 'answers late, but nobody took its place' ? false : true)
  vi.useRealTimers()
})

it('knows that it was replaced, also when the one that took its place is gone by then', async () => {
  const browser = setUp()
  const isPlaced = await replaceWorker(() => {})
  expect(await isPlaced()).toBe(true)
  browser.page = 'b'
  await replaceWorker(() => {})
  const {query} = navigator.locks
  navigator.locks.query = async () => ({held: []}) // that one was closed
  expect(await isPlaced()).toBe(false)
  navigator.locks.query = query
})

it('says no, and nothing about the browser, when nobody has a tab’s place any more', async () => {
  setUp()
  const mine = await claim(async () => {})
  expect(await mine.isHeld()).toBe(true)
  navigator.locks.query = async () => ({held: []})
  expect(await mine.isHeld()).toBe(false)
  navigator.locks.query = async () => { throw new Error('no locks') }
  await expect(mine.isHeld()).rejects.toThrow('which tab')
})

it('asks once more after it was frozen, whatever it had been told before', async () => {
  vi.useFakeTimers()
  const browser = setUp()
  const isPlaced = await replaceWorker(() => {})
  const real = navigator.locks.query
  let answer = () => {}
  navigator.locks.query = () => new Promise(resolve => { answer = () => void real().then(resolve) })
  const asked = isPlaced()
  await vi.advanceTimersByTimeAsync(0)
  // It freezes with the question open. Another takes its place, and then its time limit is over too.
  vi.setSystemTime(Date.now() + 60_000)
  browser.page = 'b'
  await replaceWorker(() => {})
  navigator.locks.query = real
  answer()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await asked).toBe(false)
  vi.useRealTimers()
})

it('waits while the login is being renewed, but not for ever', async () => {
  setUp()
  const abort = new AbortController()
  vi.stubGlobal('AbortSignal', {timeout: () => abort.signal})
  await untilLoginIsFree() // nobody renews it
  let renewed!: () => void
  void navigator.locks.request('achat-login', {}, () => new Promise<void>(resolve => { renewed = resolve }))
  let isFree = false
  const waiting = untilLoginIsFree().then(() => { isFree = true })
  await pass(500)
  expect(isFree).toBe(false)
  renewed()
  await waiting
  void navigator.locks.request('achat-login', {}, () => new Promise<void>(() => {}))
  const inVain = untilLoginIsFree()
  abort.abort()
  await inVain
})

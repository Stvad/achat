import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import '../../public/sw/deliveries.js'
import {createDeliveries, type Deliveries, type Delivery, type DeliveryEnded, type IsDelivered} from './deliveries'
import type {UploadNews} from './uploads'

// Who delivers a file: the page, the service worker, or the browser in the background. Achat leaves the screen, is frozen, closed and opened again at
// any moment, connections break off, logins run out, and somebody pauses what the browser does. Never two at once, because each begins with the first byte.
// And where the browser can go on alone, it has every file as soon as achat isn't on the screen, except for those that it had once already, and as many as
// it takes: as Chrome, one for each time that somebody uses achat. In the end the server has them all.

const worker = globalThis as unknown as {
  deliveries: Deliveries
  deliveryEnded: DeliveryEnded
  isDelivered: IsDelivered
  borrowLogin: () => Promise<object>
  tellOfHands: (address: string) => void
  deliverHere: (registration: object) => Promise<void>
  giveToBrowser: (registration: object) => Promise<void>
  deliveredInBackground: (registration: object) => Promise<void>
}
const {deliveryEnded: ended, isDelivered} = worker
const ORIGIN = 'https://one.example'
const LOGIN = {homeserver: ORIGIN, token: 't', userId: 'me'}
const authorization = `Bearer ${LOGIN.token}`
const addressIn = (url: string) => `mxc://one.example/${/one\.example\/([^/?]+)(?:\?.*)?$/.exec(url)![1]}`
beforeEach(() => { vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 1_800_000_000_000}) })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const settle = async () => { for (let i = 0; i < 25; i++) await new Promise<void>(resolve => { setImmediate(resolve) }) }

/** As the browser's: shared ones together, any other alone, in their turn. */
const createLocks = () => {
  let held: {isShared: boolean; owner: unknown}[] = []
  let waiting: {isShared: boolean; owner: unknown; go: () => void}[] = []
  const next = () => {
    const [first] = waiting
    if (!first || (held.length && !(first.isShared && held.every(({isShared}) => isShared)))) return
    waiting = waiting.slice(1)
    held.push(first)
    first.go()
    next()
  }
  return {
    take: (owner: unknown, isShared: boolean, act: () => Promise<void>) => new Promise<void>((resolve, reject) => {
      const one = {isShared, owner, go: () => void act().then(resolve, reject).finally(() => {
        held = held.filter(other => other !== one)
        next()
      })}
      waiting.push(one)
      next()
    }),
    held: () => held.map(({isShared}) => ({name: 'achat-delivering', mode: isShared ? 'shared' : 'exclusive'})),
    /** It's gone, with all that it held. */
    end: (owner: unknown) => {
      held = held.filter(one => one.owner !== owner)
      waiting = waiting.filter(one => one.owner !== owner)
      next()
    },
  }
}

const step = fc.record({
  act: fc.constantFrom('send', 'send', 'take', 'take', 'break off', 'break off', 'leave', 'leave', 'freeze', 'freeze', 'look', 'look', 'close', 'open', 'open', 'delete', 'wait', 'wait', 'end worker', 'run out', 'pause'),
  which: fc.nat(3),
})
fuzz('one delivers, and it goes on', 80, fc.asyncProperty(fc.boolean(), fc.array(step, {maxLength: 25}), async (canGoOn, steps) => {
  const [kept, there, sent, deleted] = [new Map<string, Delivery>(), new Set<string>(), new Set<string>(), new Set<string>()]
  /** The browser had it, and it didn't work. */
  const failed = new Set<string>()
  let open: {by: 'page' | 'worker' | 'browser'; address: string; isPaused?: boolean; since: number; end: (status: number | null) => void}[] = []
  let mayGive = false
  const connect = (by: 'page' | 'worker' | 'browser', url: string, answer: (status: number | null) => void) => {
    const one = {by, address: addressIn(url), since: Date.now(), end: (status: number | null) => {
      open = open.filter(other => other !== one)
      answer(status)
    }}
    open.push(one)
    return () => { open = open.filter(other => other !== one) }
  }
  const put = (by: 'page' | 'worker', {url, signal}: Request) => new Promise<Response>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error)
    const stop = connect(by, url, status => (status === null ? reject(new TypeError('Failed to fetch')) : resolve(Response.json({}, {status}))))
    signal.addEventListener('abort', () => {
      stop()
      reject(signal.reason as Error)
    })
  })
  const has = async (url: string) => (there.has(addressIn(url)) ? new Response('film') : Response.json({errcode: 'M_NOT_YET_UPLOADED'}, {status: 504}))
  const store = {
    all: async () => [...kept.values()], get: async (address: string) => kept.get(address), put: async (one: Delivery) => void kept.set(one.address, one),
    remove: async (address: string) => void kept.delete(address),
    change: async (address: string, more: Partial<Delivery>) => {
      const one = kept.get(address)
      if (one) kept.set(address, {...one, ...more})
      return !!one
    },
  }
  const locks = createLocks()

  let run = 0
  let where: 'front' | 'away' | 'frozen' | 'closed' = 'closed'
  let thaw = () => {}
  let thawed = Promise.resolve()
  let unheard: string[] = []
  let page: ReturnType<typeof createDeliveries> | null = null
  let ids = 0
  const start = () => {
    const mine = ++run
    /** Nothing of a page goes on while it's frozen, and once it's closed, never. */
    const awake = async () => {
      await thawed
      if (mine !== run) await new Promise(() => {})
    }
    const whenAwake = <Given extends unknown[], T>(act: (...given: Given) => Promise<T>) => async (...given: Given): Promise<T> => {
      await awake()
      const result = await act(...given)
      await awake()
      return result
    }
    const upload = (tell: (news: UploadNews) => void): typeof fetch => whenAwake(async input => {
      const request = input as Request
      const {size} = await request.clone().blob()
      tell({size, sent: size, state: 'going'})
      return put('page', request)
    })
    page = createDeliveries({
      send: whenAwake(async (input: RequestInfo | URL) => (String(input).endsWith('/create')
        ? Response.json({content_uri: `mxc://one.example/${++ids}`, unused_expires_at: Date.now() + 1000 * 24 * 3600_000}) : has(String(input)))) as typeof fetch,
      upload, ended, isDelivered, borrow: whenAwake(async () => LOGIN), tell: () => {},
      isInBackground: whenAwake(async (address, isTooLong) => {
        const one = open.find(({by, address: other}) => by === 'browser' && address === other)
        if (one && isTooLong && where === 'front') one.end(null)
        return !!one && open.includes(one)
      }),
      busy: until => new Promise(begin => void locks.take(mine, true, () => {
        begin()
        return until
      })),
      store: {all: whenAwake(store.all), get: whenAwake(store.get), put: whenAwake(store.put), remove: whenAwake(store.remove), change: whenAwake(store.change)},
    })
  }

  const registration = canGoOn ? {backgroundFetch: {
    get: async (id: string) => open.find(({by, address}) => by === 'browser' && address === id) && {abort: async () => { open = open.filter(({by, address}) => by !== 'browser' || address !== id) }},
    fetch: async (id: string, request: Request) => {
      if (!mayGive) return new Promise(() => {}) // it asks somebody who doesn't look
      mayGive = false
      connect('browser', request.url, status => {
        if (status !== 200 && status !== 409) failed.add(id)
        void worker.deliveredInBackground({id, matchAll: async () => [{request, responseReady: status === null ? Promise.reject(new Error('It failed')) : Promise.resolve(Response.json({}, {status}))}]})
      })
    },
  }} : {}
  Object.assign(worker, {
    deliveries: store, borrowLogin: async () => LOGIN,
    tellOfHands: (address: string) => {
      if (where === 'frozen') unheard.push(address)
      else page?.changedHands(address)
    },
  })
  vi.stubGlobal('navigator', {locks: {query: async () => ({held: locks.held()}), request: (_: string, act: () => Promise<void>) => locks.take('worker', false, act)}, permissions: {query: async () => ({state: mayGive ? 'granted' : 'prompt'})}})
  vi.stubGlobal('fetch', async (input: Request | string) => (typeof input === 'string' ? has(input) : put('worker', input)))
  /** The service worker had something to do when somebody left, so nothing went to the browser. */
  let isBusy = false
  const handOff = () => {
    isBusy = locks.held().some(({mode}) => mode === 'exclusive')
    void worker.deliverHere(registration)
    void worker.giveToBrowser(registration)
  }

  const wake = async () => {
    where = 'front'
    mayGive = true
    thaw()
    await settle()
    unheard.splice(0).forEach(address => page?.changedHands(address))
  }
  const leave = async () => {
    if (where !== 'front') return
    where = 'away'
    handOff()
    await settle()
  }
  const doIt = async (act: string, which: number) => {
    const going = open.filter(({isPaused}) => !isPaused)
    const one = going.length ? going[which % going.length] : undefined
    if (act === 'send') {
      if (!page || where === 'frozen') return
      const size = 1_000_000 + ids
      page.announce(size, true)
      const answer = await page.fetch(new Request(`${ORIGIN}/_matrix/media/v3/upload`, {method: 'POST', body: new Blob([new Uint8Array(size)]), headers: {authorization, 'content-type': 'application/octet-stream'}}))
      sent.add((await answer.json() as {content_uri: string}).content_uri)
      if (where === 'away') handOff()
    } else if (act === 'take') {
      if (!one) return
      const wasThere = there.has(one.address)
      there.add(one.address)
      one.end(wasThere ? 409 : 200)
    } else if (act === 'break off') one?.end(null)
    else if (act === 'run out') open.find(({by, isPaused}) => by === 'browser' && !isPaused)?.end(401)
    else if (act === 'pause') open.filter(({by}) => by === 'browser').forEach(one => { one.isPaused = true })
    else if (act === 'end worker') open.filter(({by}) => by === 'worker').forEach(({end}) => end(null))
    else if (act === 'leave') await leave()
    else if (act === 'freeze' && where === 'away') {
      where = 'frozen'
      thawed = new Promise(resolve => { thaw = resolve })
      open.filter(({by}) => by === 'page').forEach(({end}) => end(null)) // it hears of that later
    } else if (act === 'look' && (where === 'away' || where === 'frozen')) await wake()
    else if (act === 'close' && where !== 'closed') {
      await leave()
      where = 'closed'
      page = null
      run++
      thaw()
      unheard = []
      open = open.filter(({by}) => by !== 'page')
      locks.end(run - 1)
    } else if (act === 'open' && where === 'closed') {
      where = 'front'
      mayGive = true
      start()
      void page!.resume()
    } else if (act === 'delete' && page && where !== 'frozen') {
      const address = [...sent][which]
      if (!address) return
      deleted.add(address)
      const dropping = page.drop(address)
      open = open.filter(({by, address: other}) => by !== 'browser' || other !== address)
      await Promise.race([dropping, settle()])
    } else if (act === 'wait') {
      open.filter(({by, since}) => by === 'worker' && Date.now() > since + 230_000).forEach(({end}) => end(null)) // after five minutes the browser ends it
      await settle()
      await vi.advanceTimersByTimeAsync(70_000)
    }
  }
  const check = (after: string) => {
    for (const address of sent) {
      const by = open.filter(one => one.address === address).map(one => one.by)
      expect(by.length, `${address} after “${after}”: ${by.join(' and ')}`).toBeLessThan(2)
      if (canGoOn && mayGive && !isBusy && (where === 'frozen' || where === 'closed') && !deleted.has(address) && !there.has(address) && !failed.has(address)) expect(by, `${address} goes on after “${after}”`).toEqual(['browser'])
    }
  }
  await doIt('open', 0)
  for (const {act, which} of steps) {
    await doIt(act, which)
    await settle()
    check(act)
  }
  if (where === 'closed') await doIt('open', 0)
  else await wake()
  for (let i = 0; i < 12; i++) {
    await settle()
    check('the end')
    for (let n = open.length; n > 0; n--) await doIt('take', 0)
    await doIt('wait', 0)
  }
  await settle()
  expect([...sent].filter(address => !deleted.has(address) && !there.has(address))).toEqual([])
  expect([...kept.keys()]).toEqual([])
}))

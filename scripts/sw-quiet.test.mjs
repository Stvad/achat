// @vitest-environment node
// How long public/sw.js waits for downloads. While it does, no newer service worker can take its place.
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const MINUTE = 60_000
const PAGE = '<script type="module" src="/assets/index-1.js"></script> /assets/engine-1.wasm'

/** `answers` says what the server does with each path: a function that gets what sends a piece, and what ends it. */
const start = answers => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const [stored, listeners, asked] = [new Map(), {}, []]
  const pathOf = request => new URL(request.url ?? request, 'https://achat.example').pathname
  const cache = {
    match: async request => stored.get(pathOf(request))?.clone(), keys: async () => [...stored.keys()].map(path => ({url: `https://achat.example${path}`})),
    put: async (request, response) => void stored.set(pathOf(request), new Response(await response.arrayBuffer(), {headers: response.headers})), delete: async request => stored.delete(pathOf(request)),
  }
  const fetch = async (request, {signal} = {}) => {
    const path = pathOf(request)
    asked.push(path)
    if (!answers[path]) return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
    await new Promise(resolve => setTimeout(resolve, answers[path].afterMs ?? 0))
    return new Response(new ReadableStream({start: body => answers[path](text => body.enqueue(new TextEncoder().encode(text)), () => body.close())}), {headers: {'content-type': path === '/' ? 'text/html' : 'text/javascript'}})
  }
  const self = {addEventListener: (type, listener) => (listeners[type] = listener), deliverHere: () => new Promise(() => {}), location: {origin: 'https://achat.example'}, clients: {matchAll: async () => []}}
  new Function('self', 'caches', 'fetch', 'importScripts', readFileSync('public/sw.js', 'utf8'))(self, {open: async () => cache}, fetch, () => {})
  /** When each thing that the browser waits for was over, in milliseconds. */
  const ask = (path, mode = 'cors') => {
    const from = Date.now()
    const [waits, answered] = [[], {}]
    const time = (promise, key) => promise.then(() => { answered[key] = Date.now() - from }, () => { answered[key] = Date.now() - from; answered.failed = true })
    listeners.fetch({request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => void time(promise, 'answer'), waitUntil: promise => void waits.push(time(promise, `wait ${waits.length}`))})
    return answered
  }
  const tell = data => {
    const from = Date.now()
    const over = {}
    listeners.message({data, waitUntil: promise => void promise.catch(() => {}).then(() => { over.at = Date.now() - from })})
    return over
  }
  return {ask, tell, stored, asked}
}
const whole = text => (send, end) => {
  send(text)
  end()
}
/** A piece every so often. */
const slowly = (count, everyMs) => (send, end) => {
  let sent = 0
  const next = () => {
    send('x')
    if (++sent < count) setTimeout(next, everyMs)
    else end()
  }
  next()
}

it('stops waiting for a file of which nothing more comes, and keeps those that came', async () => {
  const {ask, stored} = start({'/': whole(PAGE), '/assets/index-1.js': whole('code'), '/assets/engine-1.wasm': send => send('half')})
  const page = ask('/', 'navigate')
  await vi.advanceTimersByTimeAsync(0.9 * MINUTE)
  expect(page['wait 0']).toBeUndefined()
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(page['wait 0']).toBeLessThanOrEqual(1.2 * MINUTE)
  expect(stored.has('/assets/index-1.js')).toBe(true)
  expect(stored.has('/'), 'not whole, so it doesn’t open without a connection').toBe(false)
})

it('goes on waiting for a slow one, however long it takes', async () => {
  const {ask, stored} = start({'/': whole(PAGE), '/assets/index-1.js': whole('code'), '/assets/engine-1.wasm': slowly(20, 45_000)})
  const page = ask('/', 'navigate')
  await vi.advanceTimersByTimeAsync(14 * MINUTE)
  expect(page['wait 0']).toBeUndefined()
  await vi.advanceTimersByTimeAsync(2 * MINUTE)
  expect(page['wait 0']).toBeGreaterThan(14 * MINUTE)
  expect(stored.has('/')).toBe(true)
})

it.each([
  ['opens it', 1, ({ask}) => ask('/', 'navigate')], ['asks for the newest', 1, ({tell}) => tell('keep-newest')],
  ['has started without it', 2, ({tell}) => tell({started: '/assets/index-1.js', engine: 'e1'})], // to see whether that's the one that runs, then to keep it
])('goes on waiting for a slow page of achat too, when somebody %s', async (_, times, begin) => {
  const over = begin(start({'/': slowly(10, 45_000)}))
  await vi.advanceTimersByTimeAsync(20 * MINUTE)
  expect(over.at ?? over['wait 0']).toBeGreaterThan(times * 6.5 * MINUTE)
})

it('counts it, too, when a server that was slow to answer begins to', async () => {
  const late = Object.assign((send, end) => void setTimeout(() => whole('code')(send, end), 50_000), {afterMs: 50_000})
  const file = start({'/assets/index-1.js': late}).ask('/assets/index-1.js')
  await vi.advanceTimersByTimeAsync(3 * MINUTE)
  expect(file['wait 0']).toBeGreaterThan(1.5 * MINUTE)
})

it('keeps what comes after all, once nobody waits for it any more', async () => {
  let go
  const {ask, stored} = start({'/': whole(PAGE), '/assets/index-1.js': whole('code'), '/assets/engine-1.wasm': (send, end) => {
    send('half')
    go = () => whole('rest')(send, end)
  }})
  ask('/', 'navigate')
  await vi.advanceTimersByTimeAsync(3 * MINUTE)
  go()
  await vi.advanceTimersByTimeAsync(100)
  expect(await stored.get('/assets/engine-1.wasm').clone().text()).toBe('halfrest')
  expect(stored.has('/')).toBe(true)
})

it('says so after a minute if a page or a file is never answered', async () => {
  const {ask, asked} = start({})
  const [page, file] = [ask('/', 'navigate'), ask('/assets/index-1.js')]
  await vi.advanceTimersByTimeAsync(0.9 * MINUTE)
  expect([page.answer, file.answer]).toEqual([undefined, undefined])
  await vi.advanceTimersByTimeAsync(0.3 * MINUTE)
  expect([page.failed, file.failed, page['wait 0'] > 0, file['wait 0'] > 0]).toEqual([true, true, true, true])
  expect(asked, 'and nothing is asked for again by itself').toEqual(['/', '/assets/index-1.js'])
})

it('asks the server again for a file that was given up, also in the same visit', async () => {
  const answers = {}
  const {ask, asked, stored} = start(answers)
  const first = ask('/assets/index-1.js')
  await vi.advanceTimersByTimeAsync(1.2 * MINUTE)
  expect(first.failed).toBe(true)
  answers['/assets/index-1.js'] = whole('code')
  const second = ask('/assets/index-1.js')
  await vi.advanceTimersByTimeAsync(100)
  expect([second.failed, second.answer < MINUTE]).toEqual([undefined, true])
  expect(stored.has('/assets/index-1.js')).toBe(true)
  expect(asked).toHaveLength(2)
})

it('doesn’t begin one anew that was asked for just before the others were given up', async () => {
  const {ask, asked} = start({})
  ask('/assets/index-1.js')
  await vi.advanceTimersByTimeAsync(0.7 * MINUTE)
  ask('/assets/engine-1.wasm')
  await vi.advanceTimersByTimeAsync(0.4 * MINUTE)
  ask('/assets/engine-1.wasm')
  await vi.advanceTimersByTimeAsync(100)
  expect(asked).toEqual(['/assets/index-1.js', '/assets/engine-1.wasm'])
})

it('waits no longer either to mend a file, or to get the newest version for a page that asks', async () => {
  const {ask, tell, stored} = start({})
  stored.set('/assets/index-1.js', new Response('', {headers: {'content-type': 'text/javascript'}}))
  const [file, newest, started] = [ask('/assets/index-1.js'), tell('keep-newest'), tell({started: '/assets/index-1.js', engine: 'e1'})]
  await vi.advanceTimersByTimeAsync(0.9 * MINUTE)
  expect([file['wait 0'], newest.at, started.at]).toEqual([undefined, undefined, undefined])
  await vi.advanceTimersByTimeAsync(0.3 * MINUTE)
  expect([file['wait 0'], newest.at, started.at].map(at => at >= MINUTE)).toEqual([true, true, true])
})

it('gives the page that’s kept if the server never answers and a part of that is gone, because that can say what’s wrong', async () => {
  const {ask, stored} = start({})
  stored.set('/', new Response(PAGE))
  const page = ask('/', 'navigate')
  await vi.advanceTimersByTimeAsync(0.9 * MINUTE)
  expect(page.answer).toBeUndefined()
  await vi.advanceTimersByTimeAsync(0.3 * MINUTE)
  expect([page.answer >= MINUTE, page.failed]).toEqual([true, undefined])
})

it('doesn’t give one that was taken away meanwhile, because a newer engine has started in another tab', async () => {
  const {ask, stored} = start({})
  stored.set('/', new Response(PAGE))
  const page = ask('/', 'navigate')
  await vi.advanceTimersByTimeAsync(0.5 * MINUTE)
  stored.delete('/')
  await vi.advanceTimersByTimeAsync(0.7 * MINUTE)
  expect(page.failed).toBe(true)
})

it('waits five minutes at most for a file that it delivers, which nobody can see moving', async () => {
  const over = start({}).tell('deliver')
  await vi.advanceTimersByTimeAsync(4.9 * MINUTE)
  expect(over.at).toBeUndefined()
  await vi.advanceTimersByTimeAsync(0.2 * MINUTE)
  expect(over.at).toBe(5 * MINUTE)
})

it('gives up on sending the reports of the notification test, and keeps them for the next time', async () => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const limit = new AbortController()
    setTimeout(() => limit.abort(new DOMException('It took too long', 'TimeoutError')), ms)
    return limit.signal
  })
  const {tell, stored} = start({})
  const path = '/push/test/received/1'
  stored.set(path, new Response('{"pingId":"1"}'))
  const over = tell('send-push-reports')
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(over.at).toBeLessThan(MINUTE)
  expect(stored.has(path)).toBe(true)
})

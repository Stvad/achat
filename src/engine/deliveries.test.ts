import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../public/sw/deliveries.js'
import {createDeliveries, type Borrow, type Deliveries, type Delivery, type DeliveryEnded, type IsDelivered} from './deliveries'
import type {DeliveryNews, UploadNews} from './uploads'

const {deliveryEnded: ended, isDelivered} = globalThis as unknown as {deliveryEnded: DeliveryEnded; isDelivered: IsDelivered}
const UPLOAD = 'https://one.example/_matrix/media/v3/upload'
const TO = `${UPLOAD}/one.example/abc`
const NOW = 1_800_000_000_000
const HOUR = 3600_000
let kept: Map<string, Delivery>
let news: DeliveryNews[]
/** What the server says to each request, by method. A PUT waits until the test answers it. */
let create: () => Response
/** Whether it has the file, when it's asked. Null: no answer. */
let hasIt: boolean | null
/** The login on the device. */
let login: Awaited<ReturnType<Borrow>>
const signIn = (token: string, userId = '@me:x') => { login = {homeserver: 'https://one.example', token, userId} }
let busy: Promise<void>[]
/** What the browser delivers in the background. */
let away: Set<string>
/** Whether achat may take it back. */
let isOnScreen: boolean
let asked: string[]
let store: Deliveries
let puts: {login: string | null; size: number; signal: AbortSignal; answer: (status: number | null, errcode?: string | null) => void}[]
let posts: string[]
const start = (turn = async () => {}) => {
  const send = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/create')) return create()
    asked.push(url)
    if (hasIt === null) throw new TypeError('Failed to fetch')
    return hasIt ? new Response('film') : Response.json({errcode: 'M_NOT_YET_UPLOADED'}, {status: 504})
  }) as unknown as typeof fetch
  const upload = (tell: (news: UploadNews) => void): typeof fetch => async input => {
    const request = input as Request
    const size = (await request.clone().blob()).size
    if (request.method === 'GET') return new Response('else')
    if (request.method === 'POST') {
      posts.push(request.url)
      return Response.json({content_uri: 'mxc://one.example/usual'})
    }
    tell({size, sent: size, state: 'going'})
    return new Promise((resolve, reject) => {
      const end = {sendMs: 1, answerMs: 1, size, sent: size}
      request.signal.addEventListener('abort', () => reject(request.signal.reason as Error))
      puts.push({login: request.headers.get('authorization'), size, signal: request.signal, answer: (status, errcode = 'M_SOMETHING') => {
        tell({...end, state: status === 200 ? 'sent' : 'failed', status})
        if (status === null) reject(new TypeError('Failed to fetch'))
        else resolve(Response.json(status === 200 ? {} : {errcode: errcode ?? undefined}, {status}))
      }})
    })
  }
  const all = createDeliveries({send, upload, ended, isDelivered, isInBackground: async (address, isTooLong) => away.has(address) && !(isTooLong && isOnScreen && away.delete(address)), borrow: async () => login, tell: one => { if (one.address !== undefined) news.push(one) }, busy: async until => {
    busy.push(until)
    await turn()
  }, store})
  for (const size of [2_000_000, 900_000]) all.announce(size, true)
  return all
}
const file = (size = 2_000_000) => new Request(UPLOAD, {method: 'POST', body: new Blob([new Uint8Array(size)]), headers: {authorization: 'Bearer 1', 'content-type': 'application/octet-stream'}})
const said = async (answer: Promise<Response>) => (await (await answer).json() as {content_uri: string}).content_uri
const sync = (token: string) => new Request('https://one.example/_matrix/client/v3/sync', {headers: {authorization: `Bearer ${token}`}})
const states = () => news.map(({state}) => state)
const nth = async (n: number) => {
  await vi.waitFor(() => expect(puts.length).toBe(n))
  return puts[n - 1]
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW, shouldAdvanceTime: true})
  ;[kept, news, puts, posts, asked, hasIt, busy] = [new Map(), [], [], [], [], false, []]
  signIn('1')
  away = new Set()
  isOnScreen = true
  store = {
    all: async () => [...kept.values()], get: async address => kept.get(address), put: async one => { kept.set(one.address, one) }, remove: async address => { kept.delete(address) },
    change: async (address, more) => {
      const one = kept.get(address)
      if (one) kept.set(address, {...one, ...more})
      return !!one
    },
  }
  create = () => Response.json({content_uri: 'mxc://one.example/abc', unused_expires_at: NOW + 24 * HOUR})
})
afterEach(() => { vi.useRealTimers() })

it('answers the engine once the file is kept here, and delivers it then', async () => {
  const {fetch} = start()
  const answer = await fetch(file())
  expect(answer.url, 'the engine crashes without').toBe(UPLOAD)
  expect(await said(Promise.resolve(answer))).toBe('mxc://one.example/abc')
  expect(kept.get('mxc://one.example/abc')).toMatchObject({to: TO, until: NOW + 24 * HOUR})
  const put = await nth(1)
  expect(put).toMatchObject({login: 'Bearer 1', size: 2_000_000})
  put.answer(200)
  await vi.waitFor(() => expect(kept.size).toBe(0))
  expect(news.at(-1)).toMatchObject({address: 'mxc://one.example/abc', state: 'sent'})
  expect(posts).toEqual([])
})

it.each<[string, () => Request, (() => Response)?]>([
  ['a small file', () => file(900_000)],
  ['one that isn’t encrypted, such as a picture of a room', () => new Request(file(), {headers: {authorization: 'Bearer 1', 'content-type': 'image/jpeg'}})],
  ['a server that knows no such addresses', file, () => new Response('{}', {status: 404})],
  ['a server with too many of them waiting', file, () => new Response('{"errcode":"M_LIMIT_EXCEEDED"}', {status: 429})],
  ['an address that’s about to run out', file, () => Response.json({content_uri: 'mxc://one.example/abc', unused_expires_at: NOW + 1000})],
  ['an address that makes no sense', file, () => Response.json({content_uri: 'https://evil.example/', unused_expires_at: NOW + HOUR})],
])('sends as it always did: %s', async (_, request, answer) => {
  if (answer) create = answer
  expect(await said(start().fetch(request()))).toBe('mxc://one.example/usual')
  expect([kept.size, puts.length]).toEqual([0, 0])
})

it('waits with the message until the file is there where that’s asked for, and for a file that nothing is known of', async () => {
  const {fetch, announce} = start()
  expect(await said(fetch(file(3_000_000))), 'such as one from before a restart').toBe('mxc://one.example/usual')
  announce(2_000_000, false)
  expect(await said(fetch(file()))).toBe('mxc://one.example/usual')
  announce(2_000_000, true)
  expect(await said(fetch(file())), 'which of the two it is can’t be told').toBe('mxc://one.example/usual')
  expect([kept.size, puts.length]).toEqual([0, 0])
})

it.each<[string, () => Promise<void>]>([['fails', async () => { throw new Error('It’s full') }], ['never answers', () => new Promise(() => {})]])('sends as it always did where the storage %s', async (_, put) => {
  store.put = put
  const answer = said(start().fetch(file()))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await answer).toBe('mxc://one.example/usual')
})

it('leaves nothing behind when the storage was only slow', async () => {
  const {put} = store
  store.put = async one => {
    await new Promise(resolve => setTimeout(resolve, 15_000))
    await put(one)
  }
  const answer = said(start().fetch(file()))
  await vi.advanceTimersByTimeAsync(20_000)
  expect([await answer, kept.size]).toEqual(['mxc://one.example/usual', 0])
})

it('keeps nothing of one that was cancelled before its message was out', async () => {
  const {fetch} = start()
  const stop = new AbortController()
  create = () => {
    queueMicrotask(() => stop.abort())
    return Response.json({content_uri: 'mxc://one.example/abc', unused_expires_at: NOW + HOUR})
  }
  await expect(fetch(new Request(file(), {signal: stop.signal}))).rejects.toThrow()
  expect([kept.size, puts.length]).toEqual([0, 0])
})

it('tries again after a failure, with the same bytes', async () => {
  await start().fetch(file())
  ;(await nth(1)).answer(null)
  await vi.advanceTimersByTimeAsync(2000)
  ;(await nth(2)).answer(502)
  await vi.advanceTimersByTimeAsync(3000)
  expect(puts.length, 'longer each time').toBe(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect((await nth(3)).size).toBe(2_000_000)
  self.dispatchEvent(new Event('online'))
  puts[2].answer(null)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('failed'))
  await vi.waitFor(() => {
    self.dispatchEvent(new Event('online'))
    expect(puts.length, 'at once').toBe(4)
  })
})

it('takes “already there” for done only if the server has the file, because it says so of another try, too', async () => {
  await start().fetch(file())
  ;(await nth(1)).answer(409)
  await vi.waitFor(() => expect(asked).toEqual(['https://one.example/_matrix/client/v1/media/download/one.example/abc?timeout_ms=0']))
  expect([kept.size, states()]).toEqual([1, ['going', 'going']])
  hasIt = true
  await vi.advanceTimersByTimeAsync(2000)
  ;(await nth(2)).answer(409)
  await vi.waitFor(() => expect(kept.size).toBe(0))
  expect(news.at(-1)?.state).toBe('sent')
})

it('sees that the service worker has delivered it, because the server says so', async () => {
  await start().fetch(file())
  const put = await nth(1)
  kept.clear()
  hasIt = true
  put.answer(404)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('sent'))
  expect(kept.size).toBe(0)
  await start().fetch(file())
  ;(await nth(2)).answer(null)
  kept.clear()
  await vi.advanceTimersByTimeAsync(2000)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('sent'))
  expect(puts.length).toBe(2)
})

it('goes on with the bytes that it has when the device has lost them, and says nothing of “sent”', async () => {
  await start().fetch(file())
  ;(await nth(1)).answer(null)
  await vi.waitFor(() => expect(states().at(-1)).toBe('failed'))
  kept.clear()
  await vi.advanceTimersByTimeAsync(2000)
  expect((await nth(2)).size).toBe(2_000_000)
  expect([kept.size, states().includes('sent')]).toEqual([1, false])
  kept.clear()
  puts[1].answer(403)
  await vi.waitFor(() => expect(news.at(-1)).toMatchObject({state: 'lost', status: 403}))
  expect(kept.get('mxc://one.example/abc')?.lost).toEqual({status: 403})
})

it.each([[false, 'lost'], [true, 'sent']] as const)('says once the time has run out what became of one whose tries never got an answer (%s)', async (has, state) => {
  await start().fetch(file())
  ;(await nth(1)).answer(null)
  hasIt = null
  vi.setSystemTime(NOW + 38 * HOUR)
  await vi.advanceTimersByTimeAsync(6000)
  expect(asked.length).toBeGreaterThan(0)
  expect(states(), 'nobody can say yet').not.toContain(state)
  hasIt = has
  await vi.advanceTimersByTimeAsync(8000)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe(state))
  expect(puts.length, 'asking is enough').toBe(1)
  expect(kept.get('mxc://one.example/abc')?.lost).toEqual(has ? undefined : {status: null})
})

it('never deletes one without a word, however long achat was closed', async () => {
  kept.set('mxc://one.example/old', {address: 'mxc://one.example/old', to: TO, until: NOW - 32 * 24 * HOUR, file: new Blob(['x']), owner: '@me:x'})
  void start().resume()
  ;(await nth(1)).answer(404)
  await vi.waitFor(() => expect(news.at(-1)).toMatchObject({address: 'mxc://one.example/old', state: 'lost'}))
  expect(kept.size).toBe(1)
})

it('leaves somebody else’s alone who was signed in here before, and tells nobody of them', async () => {
  const {fetch} = start()
  await fetch(file())
  ;(await nth(1)).answer(401)
  signIn('2', '@other:x')
  await fetch(sync('2'))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(puts.length).toBe(1)
  await busy[0]
  kept.set('mxc://one.example/lost', {address: 'mxc://one.example/lost', to: TO, until: NOW, file: new Blob(['x']), owner: '@me:x', lost: {status: 403}})
  news = []
  const later = start()
  await later.resume()
  expect([news, puts.length, kept.size]).toEqual([[], 1, 2])
  await expect(later.sendAgain('mxc://one.example/lost')).rejects.toThrow('somebody else’s')
  signIn('3')
  await start().resume()
  expect((await nth(2)).login).toBe('Bearer 3')
})

it('stops its own try once the browser has the file, and waits for what comes of that', async () => {
  const {fetch, changedHands} = start()
  await fetch(file())
  const own = await nth(1)
  away.add('mxc://one.example/abc')
  changedHands('mxc://one.example/abc')
  await vi.waitFor(() => expect(own.signal.aborted).toBe(true))
  await vi.advanceTimersByTimeAsync(200_000)
  expect([puts.length, states().includes('cancelled'), states().includes('failed')]).toEqual([1, false, false])
  away.clear()
  kept.clear()
  hasIt = true
  changedHands('mxc://one.example/abc')
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('sent'))
  expect(puts.length).toBe(1)
})

it('goes on by itself if the browser gave up, and asks for one in the background before it begins', async () => {
  const {fetch, changedHands} = start()
  away.add('mxc://one.example/abc')
  await fetch(file())
  await vi.advanceTimersByTimeAsync(10_000)
  expect(puts).toEqual([])
  away.clear()
  changedHands('mxc://one.example/abc')
  ;(await nth(1)).answer(200)
  await vi.waitFor(() => expect(kept.size).toBe(0))
})

it('calls a refused one lost only once it’s sure that the server doesn’t have it', async () => {
  await start().fetch(file())
  hasIt = null
  ;(await nth(1)).answer(403)
  await vi.advanceTimersByTimeAsync(600_000)
  expect(states()).not.toContain('lost')
  expect(puts.length, 'all of it again would be for nothing').toBe(1)
  hasIt = true
  await vi.advanceTimersByTimeAsync(60_000)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('sent'))
})

it('takes one back that the browser has had for too long, such as paused, but only while achat is on the screen', async () => {
  const {fetch, changedHands} = start()
  await fetch(file())
  const {signal} = await nth(1)
  away.add('mxc://one.example/abc')
  kept.set('mxc://one.example/abc', {...kept.get('mxc://one.example/abc')!, handedOver: Date.now()})
  changedHands('mxc://one.example/abc')
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect([signal.aborted, puts.length]).toEqual([true, 1])
  isOnScreen = false
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  expect(puts.length).toBe(1)
  isOnScreen = true
  await vi.advanceTimersByTimeAsync(60_000)
  await nth(2)
  expect(news.at(-1), 'from now on only achat delivers it').toMatchObject({state: 'going', onlyHere: true})
  expect(news[0].onlyHere).toBeUndefined()
})

it('asks after a restart whether the browser has delivered it meanwhile, before it sends anything', async () => {
  kept.set('mxc://one.example/abc', {address: 'mxc://one.example/abc', to: TO, until: NOW + HOUR, file: new Blob(['x']), owner: '@me:x', handedOver: NOW - HOUR})
  hasIt = true
  void start().resume()
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('sent'))
  expect([puts.length, kept.size]).toEqual([0, 0])
})

it('begins only after the service worker, which goes on for up to five minutes, also if the connection comes back', async () => {
  let go = () => {}
  const turn = new Promise<void>(resolve => { go = resolve })
  const {fetch} = start(() => turn)
  await fetch(file())
  await vi.advanceTimersByTimeAsync(300_000)
  self.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(puts).toEqual([])
  go()
  await nth(1)
})

it.each([['another person’s', () => signIn('1', '@other:x'), '@other:x'], ['a newer one', () => signIn('2'), null], ['one for another server', () => { login = {homeserver: 'https://two.example', token: '1', userId: '@me:x'} }, null]])('writes down whose a file is only if the login on the device is the one it comes with (%s)', async (_, change, owner) => {
  const {fetch} = start()
  change()
  const address = await said(fetch(file()))
  expect(address).toBe(owner ? 'mxc://one.example/abc' : 'mxc://one.example/usual')
  expect([...kept.values()].map(one => one.owner)).toEqual(owner ? [owner] : [])
})

it('tells nobody else of a loss who has signed in meanwhile', async () => {
  await start().fetch(file())
  const put = await nth(1)
  hasIt = null
  put.answer(403)
  await vi.advanceTimersByTimeAsync(500)
  const {change} = store
  store.change = async (address, more) => {
    signIn('2', '@other:x')
    return change(address, more)
  }
  hasIt = false
  await vi.advanceTimersByTimeAsync(10_000)
  await vi.waitFor(() => expect(kept.get('mxc://one.example/abc')?.lost).toEqual({status: 403}))
  await vi.advanceTimersByTimeAsync(1000)
  expect(states()).not.toContain('lost')
})

it('says for how long it’s busy', async () => {
  await start().fetch(file())
  const isOver = vi.fn()
  void busy[0].then(isOver)
  const put = await nth(1)
  expect([busy.length, isOver.mock.calls.length]).toEqual([1, 0])
  put.answer(200)
  await vi.waitFor(() => expect(isOver).toHaveBeenCalled())
})

it.each([403, 401])('goes on after a refusal that isn’t the Matrix server’s (%s)', async status => {
  await start().fetch(file())
  ;(await nth(1)).answer(status, null)
  await vi.advanceTimersByTimeAsync(2000)
  await nth(2)
  expect(states()).not.toContain('lost')
})

it('waits for a newer login, which it never asks for itself', async () => {
  const {fetch} = start()
  await fetch(file())
  ;(await nth(1)).answer(401)
  await vi.advanceTimersByTimeAsync(100_000)
  expect(puts.length).toBe(1)
  signIn('2')
  await fetch(sync('2'))
  expect((await nth(2)).login).toBe('Bearer 2')
})

it.each([[403, 403], [413, 413]])('says that it’s lost when the server refuses it for good (%s)', async (status, why) => {
  await start().fetch(file())
  ;(await nth(1)).answer(status)
  await vi.waitFor(() => expect(news.at(-1)).toMatchObject({state: 'lost', status: why}))
  expect(kept.get('mxc://one.example/abc')?.lost, 'and keeps it, to send it again').toEqual({status})
})

it('goes on after a restart, once there’s a login, and says what was lost', async () => {
  const put = (address: string, over: object = {}) => kept.set(address, {address, to: TO, until: NOW + HOUR, file: new Blob(['x']), owner: '@me:x', ...over})
  put('mxc://one.example/going')
  put('mxc://one.example/lost', {lost: {status: 403}, place: {roomId: 'a', eventId: '$f', threadId: null, name: 'film.mp4', caption: null}})
  login = {why: 'signed out'}
  void start().resume()
  await vi.advanceTimersByTimeAsync(5000)
  expect([puts, news]).toEqual([[], []])
  signIn('2')
  await vi.advanceTimersByTimeAsync(10_000)
  expect((await nth(1)).login).toBe('Bearer 2')
  expect(news.filter(({state}) => state === 'lost')).toMatchObject([{address: 'mxc://one.example/lost', status: 403, place: {name: 'film.mp4'}}])
  expect(kept.size).toBe(2)
})

it('goes on after a restart also when the storage is slow to answer', async () => {
  kept.set('mxc://one.example/going', {address: 'mxc://one.example/going', to: TO, until: NOW + HOUR, file: new Blob(['x']), owner: '@me:x'})
  const {all} = store
  store.all = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(new Error('No')).mockImplementation(all)
  void start().resume()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(puts.length).toBe(1)
})

it('delivers one only once that’s stored just when those of an earlier run are read', async () => {
  const {fetch, resume, drop} = start()
  await fetch(file())
  await resume()
  await nth(1)
  await drop('mxc://one.example/abc')
  expect(puts.filter(({signal}) => !signal.aborted)).toEqual([])
})

it('stops when its message is deleted', async () => {
  const {fetch, drop} = start()
  await fetch(file())
  const {signal} = await nth(1)
  await drop('mxc://one.example/abc')
  expect([signal.aborted, kept.size]).toEqual([true, 0])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(puts.length).toBe(1)
})

it('brings nothing back that was deleted while it asked the server', async () => {
  const {fetch, drop} = start()
  await fetch(file())
  ;(await nth(1)).answer(null)
  kept.clear()
  const {put} = store
  let isPut = () => {}
  const putting = new Promise<void>(resolve => { isPut = resolve })
  store.put = async one => {
    isPut()
    await new Promise(resolve => setTimeout(resolve, 500))
    await put(one)
  }
  await vi.advanceTimersByTimeAsync(2000)
  await putting
  await Promise.all([drop('mxc://one.example/abc'), vi.advanceTimersByTimeAsync(1000)])
  await vi.advanceTimersByTimeAsync(5000)
  expect([kept.size, puts.length]).toEqual([0, 1])
})

it('gives the login to no other server', async () => {
  const other = 'https://evil.example/_matrix/media/v3/upload/evil.example/abc'
  const about = {to: other, until: NOW + HOUR, file: new Blob(['x']), owner: '@me:x'}
  kept.set('mxc://evil.example/going', {...about, address: 'mxc://evil.example/going'})
  kept.set('mxc://evil.example/lost', {...about, address: 'mxc://evil.example/lost', lost: {status: 403}})
  const {resume, sendAgain} = start()
  await resume()
  await vi.advanceTimersByTimeAsync(60_000)
  await expect(sendAgain('mxc://evil.example/lost')).rejects.toThrow('somebody else’s')
  expect([puts, posts, asked]).toEqual([[], [], []])
})

it('sends a lost one again as it always was, under a new address', async () => {
  const {fetch, sendAgain} = start()
  await fetch(file())
  ;(await nth(1)).answer(403)
  await vi.waitFor(() => expect(news.at(-1)?.state).toBe('lost'))
  const before = news.length
  expect(await sendAgain('mxc://one.example/abc')).toBe('mxc://one.example/usual')
  expect([news.length, kept.size], 'it stays lost until its message is out').toEqual([before, 1])
  await expect(sendAgain('mxc://one.example/other')).rejects.toThrow('isn’t on this device')
})

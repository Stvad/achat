import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../public/sw/deliveries.js'
import {createDeliveries, type Deliveries, type Delivery, type DeliveryEnded, type IsDelivered} from './deliveries'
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
/** Whether it has the file, when it's asked. */
let hasIt: boolean
let asked: string[]
let store: Deliveries
let puts: {login: string | null; size: number; signal: AbortSignal; answer: (status: number | null, errcode?: string | null) => void}[]
let posts: string[]
const start = () => {
  const send = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/create')) return create()
    asked.push(url)
    return new Response('', {status: hasIt ? 200 : 504})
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
  const all = createDeliveries({send, upload, ended, isDelivered, tell: one => { if (one.address !== undefined) news.push(one) }, store})
  for (const size of [2_000_000, 900_000]) all.announce(size, true)
  return all
}
const file = (size = 2_000_000) => new Request(UPLOAD, {method: 'POST', body: new Blob([new Uint8Array(size)]), headers: {authorization: 'Bearer 1', 'content-type': 'application/octet-stream'}})
const said = async (answer: Promise<Response>) => (await (await answer).json() as {content_uri: string}).content_uri
const states = () => news.map(({state}) => state)
const nth = async (n: number) => {
  await vi.waitFor(() => expect(puts.length).toBe(n))
  return puts[n - 1]
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW, shouldAdvanceTime: true})
  ;[kept, news, puts, posts, asked, hasIt] = [new Map(), [], [], [], [], false]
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

it('sees that the service worker has delivered it, and never calls that lost', async () => {
  await start().fetch(file())
  const put = await nth(1)
  kept.clear()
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

it('goes on after a refusal that isn’t the Matrix server’s', async () => {
  await start().fetch(file())
  ;(await nth(1)).answer(403, null)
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
  await fetch(new Request('https://one.example/_matrix/client/v3/sync', {headers: {authorization: 'Bearer 2'}}))
  expect((await nth(2)).login).toBe('Bearer 2')
})

it.each([[403, 403], [413, 413]])('says that it’s lost when the server refuses it for good (%s)', async (status, why) => {
  await start().fetch(file())
  ;(await nth(1)).answer(status)
  await vi.waitFor(() => expect(news.at(-1)).toMatchObject({state: 'lost', status: why}))
  expect(kept.get('mxc://one.example/abc')?.lost, 'and keeps it, to send it again').toEqual({status})
})

it('goes on after a restart, once there’s a login, and says what was lost', async () => {
  const put = (address: string, over: object = {}) => kept.set(address, {address, to: TO, until: NOW + HOUR, file: new Blob(['x']), ...over})
  put('mxc://one.example/going')
  put('mxc://one.example/lost', {lost: {status: 403}, place: {roomId: 'a', eventId: '$f', threadId: null, name: 'film.mp4', caption: null}})
  put('mxc://one.example/old', {until: NOW - 31 * 24 * HOUR})
  const {resume, fetch} = start()
  await resume()
  expect(puts).toEqual([])
  await fetch(new Request('https://one.example/_matrix/client/v3/sync', {headers: {authorization: 'Bearer 2'}}))
  await nth(1)
  expect(news.filter(({state}) => state === 'lost')).toMatchObject([{address: 'mxc://one.example/lost', status: 403, place: {name: 'film.mp4'}}])
  expect([...kept.keys()].map(address => address.split('/').pop())).toEqual(['going', 'lost'])
})

it('goes on after a restart also when the storage is slow to answer', async () => {
  kept.set('mxc://one.example/going', {address: 'mxc://one.example/going', to: TO, until: NOW + HOUR, file: new Blob(['x'])})
  const {all} = store
  store.all = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(new Error('No')).mockImplementation(all)
  void start().resume()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(states()).toEqual(['going'])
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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {followUploads, type UploadNews} from './uploads'

const URL_ = 'https://one.example/_matrix/media/v3/upload?filename=x'
/** Stands in for the browser's, and does what the test says. */
class Sending {
  static last: Sending
  upload: {onprogress?: (event: {loaded: number}) => void; onload?: () => void} = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  onloadend?: () => void
  status = 0
  statusText = ''
  responseURL = ''
  response = new ArrayBuffer(0)
  headers: Record<string, string> = {}
  body: Blob | null = null
  constructor() { Sending.last = this }
  open = vi.fn()
  setRequestHeader = (name: string, value: string) => { this.headers[name] = value }
  getAllResponseHeaders = () => 'content-type: application/json\r\nx-odd: a:b\r\n'
  send = (body: Blob) => { this.body = body }
  abort = vi.fn(() => { this.onabort!(); this.onloadend!() })
  answer(status: number, body: string) {
    Object.assign(this, {status, response: new TextEncoder().encode(body).buffer})
    this.onload!()
    this.onloadend!()
  }
}
let news: UploadNews[]
const direct = vi.fn<typeof fetch>()
const begin = async (stop = new AbortController(), body = 'abcdef') => {
  const answer = followUploads(direct, one => news.push(one))(new Request(URL_, {method: 'POST', body, headers: {authorization: 'Bearer t'}, signal: stop.signal}))
  answer.catch(() => {})
  await vi.waitFor(() => expect(Sending.last?.body).toBeTruthy())
  return {answer, sending: Sending.last, stop}
}
beforeEach(() => {
  news = []
  Sending.last = undefined!
  direct.mockReset().mockResolvedValue(new Response('direct'))
  vi.stubGlobal('XMLHttpRequest', Sending)
})
afterEach(() => { vi.unstubAllGlobals() })

it('says how much has gone out, and gives the engine the answer as fetch would', async () => {
  const {answer, sending} = await begin()
  expect([sending.open.mock.calls[0], sending.headers.authorization, await sending.body!.text()]).toEqual([['POST', URL_], 'Bearer t', 'abcdef'])
  sending.upload.onprogress!({loaded: 4})
  sending.upload.onprogress!({loaded: 5}) // too soon to say again
  sending.upload.onprogress!({loaded: 6})
  sending.upload.onload!()
  sending.answer(200, '{"content_uri":"mxc://a/b"}')
  const given = await answer
  expect(given).toMatchObject({ok: true, status: 200, url: URL_})
  expect(given.headers.get('x-odd')).toBe('a:b')
  expect(await given.json()).toEqual({content_uri: 'mxc://a/b'})
  expect(news).toMatchObject([{size: 6, sent: 0, state: 'going'}, {size: 6, sent: 4, state: 'going'}, {sent: 6, state: 'going'}, {sent: 6, state: 'sent', status: 200, answerMs: expect.any(Number)}])
})

it('leaves everything else to fetch', async () => {
  const follow = followUploads(direct, one => news.push(one))
  await follow('https://one.example/_matrix/client/v3/sync')
  await follow('https://one.example/_matrix/client/v1/media/config')
  await follow(URL_, {method: 'PUT', body: 'x'})
  expect([direct.mock.calls.length, news]).toEqual([3, []])
})

it('fails as fetch does when it breaks off', async () => {
  const {answer, sending} = await begin()
  sending.upload.onprogress!({loaded: 3})
  sending.onerror!()
  await expect(answer).rejects.toBeInstanceOf(TypeError)
  expect(news.at(-1)).toMatchObject({state: 'failed', sent: 3, status: null, answerMs: null})
})

it('ends when the engine gives it up, also before it began', async () => {
  const {answer, sending, stop} = await begin()
  stop.abort()
  await expect(answer).rejects.toMatchObject({name: 'AbortError'})
  expect([sending.abort.mock.calls.length, news.at(-1)?.state]).toEqual([1, 'cancelled'])
  Sending.last = undefined!
  await expect(followUploads(direct, () => {})(new Request(URL_, {method: 'POST', body: 'a', signal: AbortSignal.abort()}))).rejects.toMatchObject({name: 'AbortError'})
  expect(Sending.last, 'nothing goes out').toBeUndefined()
})

it('passes on what the server says, also that the login has run out', async () => {
  const {answer, sending} = await begin()
  sending.answer(401, '{"errcode":"M_UNKNOWN_TOKEN","soft_logout":true}')
  expect([(await answer).status, await (await answer).json()]).toEqual([401, {errcode: 'M_UNKNOWN_TOKEN', soft_logout: true}])
  expect(news.at(-1)).toMatchObject({state: 'failed', status: 401})
})

it.each([['<html>413 Request Entity Too Large</html>', 'M_TOO_LARGE'], ['', 'M_TOO_LARGE'], ['null', 'M_TOO_LARGE'], ['{"errcode":"M_OWN"}', 'M_OWN']])('says that a file is too large also when only a proxy does (%s)', async (body, errcode) => {
  const {answer, sending} = await begin()
  sending.answer(413, body)
  expect(await (await answer).json()).toMatchObject({errcode})
})

describe('one that hangs', () => {
  beforeEach(() => { vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']}) })
  afterEach(() => { vi.useRealTimers() })
  const MINUTE = 60_000

  it('fails after two minutes in which nothing more went out, so that the engine tries again', async () => {
    const {answer, sending} = await begin()
    vi.advanceTimersByTime(MINUTE * 1.5)
    sending.upload.onprogress!({loaded: 3})
    vi.advanceTimersByTime(MINUTE * 1.5)
    expect(sending.abort).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MINUTE)
    await expect(answer).rejects.toBeInstanceOf(TypeError)
    expect(news.at(-1)).toMatchObject({state: 'failed', sent: 3, status: null})
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits longer for the server once all of a large one is out, which would get the whole file again', async () => {
    const {sending} = await begin(undefined, 'x'.repeat(5e6))
    vi.advanceTimersByTime(MINUTE * 1.5)
    sending.upload.onload!()
    vi.advanceTimersByTime(MINUTE * 9)
    expect(sending.abort).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MINUTE)
    expect(sending.abort).toHaveBeenCalledOnce()
  })

  it('gives one of a few hundred KB as long, because on a slow connection its end can still be in the browser’s buffers', async () => {
    const {sending} = await begin(undefined, 'x'.repeat(5e5))
    sending.upload.onload!()
    vi.advanceTimersByTime(MINUTE * 9)
    expect(sending.abort).not.toHaveBeenCalled()
  })

  it('doesn’t take a small one for sent that only left for the device’s buffers', async () => {
    const {sending} = await begin()
    sending.upload.onload!()
    vi.advanceTimersByTime(MINUTE * 2)
    expect(sending.abort).toHaveBeenCalledOnce()
  })
})

it('answers or fails whatever the status is, or the room would wait for ever', async () => {
  const none = await begin()
  none.sending.answer(204, '')
  expect((await none.answer).status).toBe(204)
  Sending.last = undefined!
  const withBody = await begin()
  withBody.sending.answer(205, 'x')
  expect((await withBody.answer).status).toBe(205)
  Sending.last = undefined!
  const odd = await begin()
  vi.stubGlobal('Response', class { constructor() { throw new RangeError('no such status') } }) // as browsers do
  odd.sending.answer(999, '')
  await expect(odd.answer).rejects.toBeInstanceOf(TypeError)
  expect(news.at(-1)).toMatchObject({state: 'failed', status: 999})
})

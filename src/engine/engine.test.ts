import {afterEach, expect, it, vi} from 'vitest'
import {EngineError, frameAttachment, startEngine} from './engine'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('lets the engine finish writing before it ends, except when another one has taken its place', async () => {
  const workers: {postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; onmessage?: (event: object) => void}[] = []
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() { workers.push(this) }
  })
  const [polite, late] = [startEngine(), startEngine()]
  const ending = polite.stop()
  expect(workers[0].postMessage).toHaveBeenCalledWith({id: 1, request: {kind: 'shutdown'}}, [])
  expect(workers[0].terminate).not.toHaveBeenCalled()
  workers[0].onmessage!({data: {id: 1, value: null}})
  await ending
  expect(workers[0].terminate).toHaveBeenCalled()

  void late.stop()
  void late.stop(true)
  expect(workers[1].terminate).toHaveBeenCalled()
})

it('gives the engine time to save its login, but ends one that never finishes', async () => {
  vi.useFakeTimers()
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn()
    terminate = terminate
  })
  void startEngine().stop()
  await vi.advanceTimersByTimeAsync(18_000)
  expect(terminate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(7000)
  expect(terminate).toHaveBeenCalled()
})

it('puts a file and its thumbnail behind a header the engine can read', async () => {
  const framed = await frameAttachment(new Blob(['file!']), {file: new Blob(['th']), width: 80, height: 60})
  const header = new DataView(framed.buffer)
  expect([header.getBigUint64(0, true), header.getBigUint64(8, true), header.getUint32(16, true), header.getUint32(20, true)]).toEqual([5n, 2n, 80, 60])
  expect(new TextDecoder().decode(framed.slice(24))).toBe('file!th')
  expect((await frameAttachment(new Blob(['file!']), null)).length).toBe(29)
})

it('knows that the server refused because it was asked too much, however the engine says so', () => {
  const failure = (detail: object) => new EngineError('timeline.paginate', JSON.stringify(detail))
  expect(failure({code: 'rate_limited', retry_after_ms: 700})).toMatchObject({code: 'rate_limited', retryAfterMs: 700})
  expect(failure({code: 'rate_limited', retry_after_ms: null})).toMatchObject({code: 'rate_limited', retryAfterMs: null})
  // As the engine reports it for a page of messages.
  const frames = ['paginate', 'the server returned an error: [429 / M_LIMIT_EXCEEDED] Too many requests'].map(message => ({message, location: null, debug: null}))
  expect(failure({code: 'failed', log_id: 'e1', report: {frames, http: null, span_trace: null}})).toMatchObject({code: 'rate_limited', retryAfterMs: null})
  expect(failure({code: 'denied', report: {frames}}).code).toBe('denied')
  expect(failure({code: 'failed', report: {frames: [frames[0]]}})).toMatchObject({code: 'failed', retryAfterMs: null})
  expect(new EngineError('media', 'the download failed')).toMatchObject({code: 'failed', retryAfterMs: null})
})

it('says in plain words that the server can’t be reached, and leaves its own answers as they are', () => {
  const failure = (detail: object) => new EngineError('attachment', JSON.stringify(detail)).message
  const frames = ['media_config', 'error sending request: JsValue(TypeError: Load failed undefined)'].map(message => ({message}))
  const http = {status: null, errcode: null, message: null, body: null, url: 'https://x/config'}
  expect(failure({code: 'unavailable', report: {frames, http}})).toBe('There’s no connection to the server.')
  expect(failure({code: 'unavailable', report: {frames: [{message: 'too busy'}], http: {...http, status: 502}}})).toBe('attachment: too busy')
})

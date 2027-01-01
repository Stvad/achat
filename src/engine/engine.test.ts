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
    constructor(url: URL) { if (!/searchWorker/.test(url.href)) workers.push(this) }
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

it('starts the search index beside the engine, shows it the way there before anything else, and ends both', async () => {
  const workers: {url: string; postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; onmessage?: (event: object) => void}[] = []
  vi.stubGlobal('Worker', class {
    url: string
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor(url: URL) {
      this.url = url.href
      workers.push(this)
    }
  })
  const engine = startEngine()
  const [worker, search] = workers
  expect(search.url).toContain('searchWorker')
  void engine.rpc.session.restore().catch(() => {})
  const [[{searchPort}]] = worker.postMessage.mock.calls as [[{searchPort: MessagePort}]]
  const [[other]] = search.postMessage.mock.calls as [[MessagePort]]
  const heard = new Promise(resolve => { searchPort.onmessage = ({data}) => resolve(data) })
  other.postMessage('from the index')
  expect(await heard).toBe('from the index')
  searchPort.close()
  await engine.stop(true)
  expect([worker.terminate, search.terminate].map(({mock}) => mock.calls.length)).toEqual([1, 1])
})

it('ends the search index with an engine that crashed', () => {
  const ended: string[] = []
  const workers: {onmessage?: (event: object) => void}[] = []
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn()
    terminate = () => void ended.push(/searchWorker/.test(this.url.href) ? 'search' : 'engine')
    onmessage?: (event: object) => void
    constructor(readonly url: URL) { workers.push(this) }
  })
  startEngine()
  workers[0].onmessage!({data: {crashed: 'Out of memory'}})
  expect(ended).toEqual(['engine', 'search'])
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

it('passes on that the device has a connection again', () => {
  const postMessage = vi.fn()
  vi.stubGlobal('Worker', class {
    postMessage = postMessage
    terminate = vi.fn()
  })
  startEngine()
  dispatchEvent(new Event('online'))
  expect(postMessage).toHaveBeenLastCalledWith({id: 1, request: {kind: 'online'}}, [])
})

it('keeps what it hears of edits until somebody listens', () => {
  const workers: {onmessage?: (event: object) => void}[] = []
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn()
    onmessage?: (event: object) => void
    constructor() { workers.push(this) }
  })
  const engine = startEngine()
  const say = (fate: string) => workers[0].onmessage!({data: {editNews: {fate}}})
  say('sending')
  const heard: string[] = []
  engine.onEditNews(({fate}) => heard.push(fate))
  say('refused')
  expect(heard).toEqual(['sending', 'refused'])
})

it('puts a file and its thumbnail behind a header the engine can read', async () => {
  const framed = await frameAttachment(new Blob(['file!']), {file: new Blob(['th']), width: 80, height: 60})
  const header = new DataView(framed.buffer)
  expect([header.getBigUint64(0, true), header.getBigUint64(8, true), header.getUint32(16, true), header.getUint32(20, true)]).toEqual([5n, 2n, 80, 60])
  expect(new TextDecoder().decode(framed.slice(24))).toBe('file!th')
  expect((await frameAttachment(new Blob(['file!']), null)).length).toBe(29)
})

it('says how long the server wants to be left alone, if it does', () => {
  const failure = (detail: object) => new EngineError('timeline.paginate', JSON.stringify(detail))
  expect(failure({code: 'rate_limited', retry_after_ms: 700}).retryAfterMs).toBe(700)
  expect(failure({code: 'rate_limited', retry_after_ms: null}).retryAfterMs).toBeNull()
  expect(new EngineError('media', 'the download failed').retryAfterMs).toBeNull()
})

it('takes only the server’s own refusals for one, and what a firewall or a proxy says for no answer', () => {
  const failure = (code: string, status: number, errcode: string | null) =>
    new EngineError('request', JSON.stringify({code, report: {frames: [], http: {status, errcode, message: null, body: null, url: null}}}))
  expect(failure('denied', 403, 'M_FORBIDDEN')).toMatchObject({code: 'denied', errcode: 'M_FORBIDDEN', status: 403, isUnreachable: false})
  expect(failure('not_found', 404, 'M_NOT_FOUND')).toMatchObject({code: 'not_found', errcode: 'M_NOT_FOUND'})
  expect(failure('denied', 403, null)).toMatchObject({code: 'unavailable', errcode: null, status: 403, isUnreachable: true})
  expect(failure('not_found', 404, null)).toMatchObject({code: 'unavailable', errcode: null})
  expect(new EngineError('request', JSON.stringify({code: 'unavailable', report: {frames: [], http: {status: 502, errcode: null}}})).isUnreachable, 'something answered').toBe(false)
  // The engine itself also refuses, such as a wrong recovery key.
  expect(new EngineError('request', JSON.stringify({code: 'denied', report: {frames: [], http: null}})).code).toBe('denied')
})

it('says in plain words that the server can’t be reached, and leaves its own answers as they are', () => {
  const failure = (detail: object) => new EngineError('attachment', JSON.stringify(detail)).message
  const frames = ['media_config', 'error sending request: JsValue(TypeError: Load failed undefined)'].map(message => ({message}))
  const http = {status: null, errcode: null, message: null, body: null, url: 'https://x/config'}
  expect(failure({code: 'unavailable', report: {frames, http}})).toBe('There’s no connection to the server.')
  expect(failure({code: 'identity_changed', user_ids: ['@bea:x'], report: {frames, http: null}})).toBe('Someone here has a new identity since you verified them, so nothing was sent.')
  expect(failure({code: 'unavailable', report: {frames: [{message: 'too busy'}], http: {...http, status: 502}}})).toBe('attachment: too busy')
})

it('tells everybody who listens which files are still to be delivered, and has the service worker go on once achat isn’t in front', () => {
  const workers: {onmessage?: (event: object) => void}[] = []
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() { workers.push(this as object) }
  })
  const postMessage = vi.fn()
  Object.defineProperty(navigator, 'serviceWorker', {value: {controller: {postMessage}}, configurable: true})
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const leave = () => document.dispatchEvent(new Event('visibilitychange'))
  const engine = startEngine()
  const tell = (address: string, state: string) => workers[0].onmessage!({data: {upload: {address, state, size: 1, sent: 0}}})
  expect(engine.hasUndelivered()).toBe(false)
  tell('mxc://x/lost', 'lost')
  expect(engine.hasUndelivered()).toBe(true)
  leave()
  expect(postMessage).not.toHaveBeenCalled()
  tell('mxc://x/there', 'sent')
  tell('mxc://x/going', 'going')
  expect(postMessage, 'one that comes while nobody looks').toHaveBeenCalledExactlyOnceWith('deliver')
  tell('mxc://x/going', 'going')
  expect(postMessage).toHaveBeenCalledTimes(1)
  const listen = () => {
    const heard: unknown[] = []
    engine.onUpload(({address}) => heard.push(address))
    return heard
  }
  expect([listen(), listen()]).toEqual([['mxc://x/lost', 'mxc://x/going'], ['mxc://x/lost', 'mxc://x/going']])
  leave()
  expect(postMessage).toHaveBeenCalledTimes(2)
  void engine.stop(true)
  leave()
  expect(postMessage).toHaveBeenCalledTimes(2)
  visibility.mockRestore()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

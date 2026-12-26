import {afterEach, expect, it, vi} from 'vitest'
import {frameAttachment, startEngine} from './engine'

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
  await vi.advanceTimersByTimeAsync(15_000)
  expect(terminate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(terminate).toHaveBeenCalled()
})

it('puts a file and its thumbnail behind a header the engine can read', async () => {
  const framed = await frameAttachment(new Blob(['file!']), {file: new Blob(['th']), width: 80, height: 60})
  const header = new DataView(framed.buffer)
  expect([header.getBigUint64(0, true), header.getBigUint64(8, true), header.getUint32(16, true), header.getUint32(20, true)]).toEqual([5n, 2n, 80, 60])
  expect(new TextDecoder().decode(framed.slice(24))).toBe('file!th')
  expect((await frameAttachment(new Blob(['file!']), null)).length).toBe(29)
})

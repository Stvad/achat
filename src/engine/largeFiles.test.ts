// @vitest-environment node
import {afterEach, expect, it, vi} from 'vitest'
import {EngineError} from './engine'
import {createLargeFiles} from './largeFiles'

const ADDRESS = 'mxc://two.example/abc'
const on = () => new AbortController().signal
const codeOf = (why: unknown) => new EngineError('getFile', (why as Error).message)
/** A body that gives these pieces, and then ends, or goes silent. */
const bodyOf = (pieces: readonly number[], isCut = false) => {
  const left = [...pieces]
  const cancel = vi.fn()
  return {cancel, body: new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull: control => {
      const size = left.shift()
      if (size !== undefined) control.enqueue(new Uint8Array(size).fill(size))
      else if (!isCut) control.close()
      else return new Promise(() => {})
    }, cancel,
  })}
}
const setUp = (answer: (signal: AbortSignal) => Response | Promise<Response>, borrow = async () => ({homeserver: 'https://one.example', token: 't', userId: '@me:one.example'}) as Awaited<ReturnType<Parameters<typeof createLargeFiles>[0]['borrow']>>) => {
  const asked = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const {signal} = init!
    const found = await answer(signal!)
    // As a browser does with a body once its request is called off.
    return found.body ? new Response(found.body.pipeThrough(new TransformStream(), {signal: signal!}), found) : found
  })
  return {asked, files: createLargeFiles({send: asked, askForFile: (send, input, init) => send(input, init), borrow, upload: tell => async (input, init) => {
    tell({size: 9, sent: 4, state: 'going'})
    return asked(input, init)
  }})}
}
afterEach(() => void vi.useRealTimers())

it('gets a file whole from the person’s own server, and says how far it is', async () => {
  const {files, asked} = setUp(() => new Response(bodyOf([1, 2, 3]).body))
  const told: number[] = []
  expect([...await files.get(ADDRESS, 6, size => told.push(size), on())]).toEqual([1, 2, 2, 3, 3, 3])
  expect(told).toEqual([1, 3, 6])
  expect(asked.mock.calls[0]).toMatchObject(['https://one.example/_matrix/client/v1/media/download/two.example/abc', {headers: {authorization: 'Bearer t'}}])
})

it('takes in no more than was said, however much comes', async () => {
  const {body} = bodyOf([5, 5, 5, 5], true)
  const {files} = setUp(() => new Response(body))
  const told: number[] = []
  await expect(files.get(ADDRESS, 9, size => told.push(size), on())).rejects.toThrow('too_large')
  expect(told).toEqual([5])
})

it.each([
  ['M_NOT_FOUND', 404, 'media_not_found'], ['M_NOT_YET_UPLOADED', 504, 'media_not_found'], ['M_LIMIT_EXCEEDED', 429, 'unavailable'], [undefined, 404, 'unavailable'],
])('says that the server has none only if that’s what it says: %s with %s', async (errcode, status, code) => {
  const {files} = setUp(() => Response.json({errcode}, {status}))
  expect(codeOf(await files.get(ADDRESS, 9, () => {}, on()).catch((why: unknown) => why))).toMatchObject({code, status})
})

it('asks nobody without a login', async () => {
  const {files, asked} = setUp(() => new Response(), async () => ({why: 'signed out'}))
  await expect(files.get(ADDRESS, 9, () => {}, on())).rejects.toThrow('unavailable')
  await expect(files.put(new Uint8Array(3), () => {}, on())).rejects.toThrow('unavailable')
  expect(asked).not.toHaveBeenCalled()
})

it('doesn’t wait for ever for a login', async () => {
  vi.useFakeTimers()
  const {files} = setUp(() => new Response(), () => new Promise(() => {}))
  const ended = [files.get(ADDRESS, 9, () => {}, on()), files.put(new Uint8Array(3), () => {}, on())].map(one => one.catch(() => 'ended'))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await Promise.all(ended)).toEqual(['ended', 'ended'])
})

it('ends at once when it’s called off, before and while it comes', async () => {
  const early = setUp(signal => new Promise((_, reject) => { if (signal.aborted) reject(signal.reason as Error) }))
  await expect(early.files.get(ADDRESS, 9, () => {}, AbortSignal.abort())).rejects.toThrow()
  const calling = new AbortController()
  const {files} = setUp(() => new Response(bodyOf([5], true).body))
  await expect(files.get(ADDRESS, 9, () => calling.abort(), calling.signal)).rejects.toThrow()
})

it('gives up once nothing more comes for a minute, and not sooner', async () => {
  vi.useFakeTimers()
  const pieces = [1, 1, 1]
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({pull: async control => {
    await new Promise(resolve => setTimeout(resolve, 50_000))
    if (!pieces.length) return new Promise(() => {})
    control.enqueue(new Uint8Array(pieces.pop()!))
  }}, {highWaterMark: 0})
  const {files} = setUp(() => new Response(body))
  const told: number[] = []
  let ended = false
  const getting = files.get(ADDRESS, 9, size => told.push(size), on()).catch(() => { ended = true })
  await vi.advanceTimersByTimeAsync(155_000)
  expect([told, ended]).toEqual([[1, 2, 3], false])
  await vi.advanceTimersByTimeAsync(60_000)
  await getting
  expect(ended).toBe(true)
})

it('puts a file there as it is, and gives its address', async () => {
  const {files, asked} = setUp(() => Response.json({content_uri: ADDRESS}))
  const told: number[] = []
  expect(await files.put(new Uint8Array([1, 2]), size => told.push(size), on())).toBe(ADDRESS)
  expect([told, asked.mock.calls[0]]).toMatchObject([[4], ['https://one.example/_matrix/media/v3/upload', {method: 'POST', body: new Uint8Array([1, 2])}]])
})

it('says what the server said when it doesn’t take one', async () => {
  const {files} = setUp(() => Response.json({errcode: 'M_TOO_LARGE'}, {status: 413}))
  expect(codeOf(await files.put(new Uint8Array(3), () => {}, on()).catch((why: unknown) => why))).toMatchObject({errcode: 'M_TOO_LARGE', status: 413})
  await expect(setUp(() => Response.json({})).files.put(new Uint8Array(3), () => {}, on())).rejects.toThrow('unavailable')
})

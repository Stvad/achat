// @vitest-environment node
import {afterEach, expect, it, vi} from 'vitest'
import {EngineError} from './engine'
import {createLargeFiles} from './largeFiles'

const ADDRESS = 'mxc://two.example/abc'
const on = () => new AbortController()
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
/** What was said of each address: whether it's of the person's own server. */
const own: boolean[] = []
const isDelivered = vi.fn(async () => true)
const setUp = (answer: (signal: AbortSignal) => Response | Promise<Response>, borrow = async () => ({homeserver: 'https://one.example', token: 't', userId: '@me:one.example'}) as Awaited<ReturnType<Parameters<typeof createLargeFiles>[0]['borrow']>>) => {
  const asked = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const {signal} = init!
    const found = await answer(signal!)
    // As a browser does with a body once its request is called off.
    return found.body ? new Response(found.body.pipeThrough(new TransformStream(), {signal: signal!}), found) : found
  })
  return {asked, files: createLargeFiles({send: asked, askForFile: (send, input, init, isOwn) => {
    void isOwn!().then(is => own.push(is))
    return send(input, init)
  }, isDelivered, borrow, upload: tell => async (input, init) => {
    tell({size: 9, sent: 4, state: 'going'})
    return asked(input, init)
  }})}
}
afterEach(() => void vi.useRealTimers())

it('gets a file whole from the person’s own server, and says how far it is', async () => {
  const {files, asked} = setUp(() => new Response(bodyOf([1, 2, 3]).body))
  const told: number[] = []
  expect([...await files.get(ADDRESS, 6, size => told.push(size), on())]).toEqual([1, 2, 2, 3, 3, 3])
  expect(told[0]).toBe(1)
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
  const called = new AbortController()
  called.abort()
  const early = setUp(signal => new Promise((_, reject) => { if (signal.aborted) reject(signal.reason as Error) }))
  await expect(early.files.get(ADDRESS, 9, () => {}, called)).rejects.toThrow()
  const calling = new AbortController()
  const {files} = setUp(() => new Response(bodyOf([5], true).body))
  await expect(files.get(ADDRESS, 9, () => calling.abort(), calling)).rejects.toThrow()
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

it('waits for the engine to renew a login that has run out, and asks once more with that', async () => {
  vi.useFakeTimers()
  const logins = ['old', 'old', 'old', 'new']
  let asks = 0
  const {files, asked} = setUp(() => (++asks === 1 ? Response.json({errcode: 'M_UNKNOWN_TOKEN'}, {status: 401}) : new Response(bodyOf([2]).body)), async () => ({homeserver: 'https://one.example', token: logins.shift() ?? 'new', userId: '@me:one.example'}))
  const getting = files.get(ADDRESS, 2, () => {}, on())
  await vi.advanceTimersByTimeAsync(5000)
  expect([...await getting]).toEqual([2, 2])
  expect(asked.mock.calls.map(([, init]) => (init!.headers as Record<string, string>).authorization)).toEqual(['Bearer old', 'Bearer new'])
})

it('gives up on a login that nobody renews', async () => {
  vi.useFakeTimers()
  const {files, asked} = setUp(() => Response.json({errcode: 'M_UNKNOWN_TOKEN'}, {status: 401}))
  const putting = files.put(new Uint8Array(3), () => {}, on()).catch(codeOf)
  await vi.advanceTimersByTimeAsync(40_000)
  expect([await putting, asked.mock.calls.length]).toMatchObject([{status: 401}, 1])
})

it('doesn’t know whether the server has a file without a login', async () => {
  expect(await setUp(() => new Response()).files.has(ADDRESS)).toBe(true)
  expect(isDelivered).toHaveBeenLastCalledWith(expect.anything(), 'https://one.example/_matrix/client/v1/media/download/two.example/abc', 'Bearer t')
  expect(await setUp(() => new Response(), async () => ({why: 'signed out'})).files.has(ADDRESS)).toBeNull()
})

it('says whether a file is on the person’s own server, because another one’s trouble looks as if the file was lost', async () => {
  own.length = 0
  const {files} = setUp(() => new Response(bodyOf([1]).body))
  await files.get(ADDRESS, 1, () => {}, on())
  await setUp(() => new Response(bodyOf([1]).body)).files.get('mxc://one.example/abc', 1, () => {}, on())
  expect(own).toEqual([false, true])
})

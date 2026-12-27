import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {forgetUploadLimit, rememberUploadLimit} from './uploadLimit'

const SERVER = 'https://one.example'
const asked = (server = SERVER) => `${server}/_matrix/client/v1/media/config`
const limit = (bytes: unknown) => Response.json({'m.upload.size': bytes})
const offline = () => { throw new TypeError('Failed to fetch') }
let answer: () => Response
let fetching: typeof fetch
let caches: Map<string, Map<string, Response>>
/** An engine that just started, on the same device. */
const start = () => { fetching = rememberUploadLimit(async () => answer()) }
const sizeFrom = async (url = asked()) => {
  const {'m.upload.size': size} = await (await fetching(url)).json() as Record<string, unknown>
  await new Promise(resolve => setTimeout(resolve)) // it's kept a moment later
  return size
}
beforeEach(() => {
  caches = new Map()
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      const kept = caches.get(name) ?? new Map<string, Response>()
      caches.set(name, kept)
      return {put: async (key: string, response: Response) => void kept.set(key, response), match: async (key: string) => kept.get(key)?.clone()}
    },
    delete: async (name: string) => caches.delete(name),
  })
  start()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('knows the server’s last answer when there’s no connection, also after a restart', async () => {
  answer = () => limit(100)
  expect(await sizeFrom()).toBe(100)
  answer = () => limit(50)
  expect(await sizeFrom()).toBe(50)
  answer = offline
  start()
  expect([await sizeFrom(), await sizeFrom()]).toEqual([50, 50])
})

it('answers with the address that was asked, without which the engine crashes', async () => {
  answer = () => limit(100)
  await sizeFrom()
  answer = offline
  for (const request of [asked(), new Request(asked())]) expect(await fetching(request)).toMatchObject({url: asked(), ok: true, status: 200})
})

it.each([401, 404, 500, 502])('leaves an answer of the server as it is (%i)', async status => {
  answer = () => limit(100)
  await sizeFrom()
  answer = () => Response.json({errcode: 'M_ANY', 'm.upload.size': 1}, {status})
  expect((await fetching(asked())).status).toBe(status)
  answer = offline
  expect(await sizeFrom(), 'and doesn’t keep it').toBe(100)
})

it.each([['no limit', () => Response.json({})], ['words', () => limit('much')], ['a page of a hotel', () => new Response('<html>Sign in to the WiFi')]])('keeps nothing but a number (%s)', async (_, odd) => {
  answer = odd
  expect((await fetching(asked())).ok).toBe(true)
  answer = offline
  await expect(fetching(asked())).rejects.toThrow('Failed to fetch')
})

it('takes an answer that breaks off for no connection', async () => {
  answer = () => limit(100)
  await sizeFrom()
  answer = () => new Response(new ReadableStream({start: controller => controller.error(new TypeError('network error'))}))
  expect(await sizeFrom()).toBe(100)
})

it('keeps to one server, and to this question', async () => {
  answer = () => limit(100)
  await sizeFrom()
  answer = offline
  await expect(fetching(asked('https://other.example'))).rejects.toThrow('Failed to fetch')
  await expect(fetching(`${SERVER}/_matrix/client/v3/account/whoami`)).rejects.toThrow('Failed to fetch')
  expect(await sizeFrom(`${SERVER}/_matrix/media/v3/config`), 'as older servers are asked').toBe(100)
})

/** A connection that lets nothing through, until `arrive`. As the browser does, it ends when whoever asked gives up. */
const hanging = () => {
  let arrive: (answer: Response) => void = () => {}
  fetching = rememberUploadLimit((input, init) => new Promise((resolve, reject) => {
    arrive = resolve
    new Request(input, init).signal.addEventListener('abort', () => reject(new Error('given up')))
  }))
  return (answer: Response) => arrive(answer)
}
/** The engine takes a file without knowing the limit once it has waited this long, for each file anew. */
const ENGINE_WAITS_MS = 3000

it('gives the kept answer when the connection hangs, before the engine gives up, and still learns from a late one', async () => {
  answer = () => limit(100)
  await sizeFrom()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const arrive = hanging()
  const engine = new AbortController()
  const asking = fetching(new Request(asked(), {signal: engine.signal}))
  const told = vi.fn()
  void asking.then(told)
  await vi.advanceTimersByTimeAsync(500)
  expect(told, 'a slow connection isn’t none').not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(ENGINE_WAITS_MS - 600)
  expect(told).toHaveBeenCalled()
  expect(await (await asking).json()).toEqual({'m.upload.size': 100})
  vi.useRealTimers()
  engine.abort() // it always does when it's done with an answer
  arrive(limit(50))
  await new Promise(resolve => setTimeout(resolve))
  answer = offline
  start()
  expect(await sizeFrom()).toBe(50)
})

it('waits for the server when there’s no kept answer', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const arrive = hanging()
  const asking = fetching(asked())
  await vi.advanceTimersByTimeAsync(60_000)
  arrive(limit(70))
  expect(await (await asking).json()).toEqual({'m.upload.size': 70})
  vi.useRealTimers()
})

it('forgets it with the login', async () => {
  answer = () => limit(100)
  await sizeFrom()
  await forgetUploadLimit()
  expect([...caches.keys()]).toEqual([])
  answer = offline
  await expect(fetching(asked())).rejects.toThrow('Failed to fetch')
})

it('works as before where the browser keeps nothing', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('caches', {open: () => Promise.reject(new Error('private')), delete: () => Promise.reject(new Error('private'))})
  answer = () => limit(100)
  expect(await sizeFrom()).toBe(100)
  answer = offline
  await expect(fetching(asked())).rejects.toThrow('Failed to fetch')
})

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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('knows the server’s last answer when there’s no connection, also after a restart', async () => {
  answer = () => limit(100)
  expect(await sizeFrom()).toBe(100)
  answer = offline
  start()
  expect([await sizeFrom(), await sizeFrom()]).toEqual([100, 100])
})

it('gives the kept answer at once, and what the server says meanwhile from then on', async () => {
  answer = () => limit(100)
  await sizeFrom()
  const arrive = hanging()
  const engine = new AbortController()
  const told = vi.fn()
  const asking = fetching(new Request(asked(), {signal: engine.signal}))
  void asking.then(told)
  await new Promise(resolve => setTimeout(resolve))
  expect(told, 'the engine gives up after a while').toHaveBeenCalled()
  expect(await (await asking).json()).toEqual({'m.upload.size': 100})
  engine.abort() // it always does when it's done with an answer
  arrive(limit(50))
  await new Promise(resolve => setTimeout(resolve))
  answer = offline
  start()
  expect(await sizeFrom()).toBe(50)
})

it('answers with the address that was asked, without which the engine crashes', async () => {
  answer = () => limit(100)
  await sizeFrom()
  answer = offline
  for (const request of [asked(), new Request(asked())]) expect(await fetching(request)).toMatchObject({url: asked(), ok: true, status: 200})
})

it.each([401, 404, 500, 502])('leaves an answer of the server as it is (%i)', async status => {
  answer = () => Response.json({errcode: 'M_ANY', 'm.upload.size': 1}, {status})
  expect((await fetching(asked())).status).toBe(status)
  answer = offline
  await expect(fetching(asked()), 'and doesn’t keep it').rejects.toThrow('Failed to fetch')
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
it('waits for the server when there’s no kept answer', async () => {
  const arrive = hanging()
  const told = vi.fn()
  const asking = fetching(asked())
  void asking.then(told)
  await new Promise(resolve => setTimeout(resolve))
  expect(told).not.toHaveBeenCalled()
  arrive(limit(70))
  expect(await (await asking).json()).toEqual({'m.upload.size': 70})
})

it('gives the server’s answer when storage hangs', async () => {
  vi.stubGlobal('caches', {open: () => new Promise(() => {})})
  answer = () => limit(100)
  expect(await sizeFrom()).toBe(100)
})

it('prefers the kept answer to one of the server that says no limit, however late storage is', async () => {
  answer = () => limit(100)
  await sizeFrom()
  const {open} = globalThis.caches
  let goOn = () => {}
  const late = new Promise<void>(resolve => { goOn = resolve })
  vi.stubGlobal('caches', {open: async (name: string) => { await late; return open(name) }})
  answer = () => Response.json({errcode: 'M_ANY'}, {status: 502})
  const size = sizeFrom()
  await new Promise(resolve => setTimeout(resolve))
  goOn()
  expect(await size).toBe(100)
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

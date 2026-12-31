import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createCaches} from './caches.testing'
import {forgetListCopies, keepListCopies} from './listCopies'

const at = ({type = 'dev.achat.reminders', person = '@me:x', server = 'one'} = {}) => `https://${server}.example/_matrix/client/v3/user/${encodeURIComponent(person)}/account_data/${type}`
const [FIRST, SECOND] = ['{"encrypted":{"k":{"ciphertext":"one"}}}', '{"encrypted":{"k":{"ciphertext":"two"}}}']
const offline = async () => { throw new TypeError('Failed to fetch') }
const says = (text: string, status = 200) => async () => new Response(text, {status})
let answer: (request: Request) => Promise<Response>
let fetching: typeof fetch
const tell = vi.fn()
const settle = () => new Promise(resolve => setImmediate(resolve))
const get = async (url = at(), init?: RequestInit) => {
  const response = await fetching(url, init)
  await settle() // it's kept a moment later
  return [response.status, await response.text(), response.url]
}
const save = async (body: string) => {
  const {ok} = await fetching(new Request(at(), {method: 'PUT', body}))
  await settle()
  return ok
}
/** What there is without a connection. */
const kept = async (url = at()) => {
  answer = offline
  return get(url).then(([, text]) => text, () => null)
}
beforeEach(() => {
  vi.stubGlobal('caches', createCaches())
  tell.mockClear()
  fetching = keepListCopies((async (input: Request | string) => answer(new Request(input))) as typeof fetch, tell)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('answers with what the server had last when there’s no connection, and says so first', async () => {
  answer = says(FIRST)
  expect((await get()).slice(0, 2)).toEqual([200, FIRST])
  expect(tell).not.toHaveBeenCalled()
  answer = offline
  for (let i = 0; i < 2; i++) expect(await get()).toEqual([200, FIRST, at()])
  expect(tell.mock.calls).toEqual([['dev.achat.reminders'], ['dev.achat.reminders']])
})

it('has what this device saved, once the server has taken it', async () => {
  answer = says(FIRST)
  await get()
  answer = says('{}', 500)
  expect(await save(SECOND)).toBe(false)
  answer = offline
  await expect(save(SECOND)).rejects.toThrow('Failed')
  expect(await kept()).toBe(FIRST)
  answer = async request => new Response('{}', {status: await request.text() === SECOND ? 200 : 400})
  expect(await save(SECOND)).toBe(true)
  expect(await kept()).toBe(SECOND)
})

it('keeps no answer to what was asked before the last save', async () => {
  const {promise, resolve} = Promise.withResolvers<Response>()
  answer = () => promise
  const asking = get()
  answer = says('{}')
  await save(SECOND)
  resolve(new Response(FIRST))
  expect((await asking)[1]).toBe(FIRST)
  expect(await kept()).toBe(SECOND)
})

it('writes one after the other, also if the storage takes longer for the first', async () => {
  const {promise: awake, resolve: wake} = Promise.withResolvers<void>()
  const storage = caches
  let isFirst = true
  answer = says(FIRST)
  await save(FIRST) // the reading below has something to find
  vi.stubGlobal('caches', {...storage, open: async (name: string) => {
    const cache = await storage.open(name)
    return {...cache, put: async (...given: Parameters<Cache['put']>) => {
      if (isFirst) {
        isFirst = false
        await awake
      }
      return cache.put(...given)
    }}
  }})
  await save(FIRST)
  await save(SECOND)
  wake()
  await settle()
  expect(await kept()).toBe(SECOND)
})

it('forgets it once Matrix itself says that there’s none, and goes by no other page or error', async () => {
  answer = says(FIRST)
  await get()
  for (const [text, status] of [['{"errcode":"M_UNKNOWN"}', 502], ['<html>Sign in to this wifi</html>', 200], ['<html>Not found</html>', 404], ['{"errcode":"M_UNRECOGNIZED"}', 404], ['null', 200]] as const) {
    answer = says(text, status)
    expect((await get()).slice(0, 2)).toEqual([status, text])
    expect(await kept(), text).toBe(FIRST)
  }
  answer = says('{"errcode":"M_NOT_FOUND"}', 404)
  expect((await get())[0]).toBe(404)
  expect(await kept()).toBeNull()
})

it('is for each person and server apart, and for no other entry', async () => {
  answer = says(FIRST)
  const others = [{type: 'm.direct'}, {type: 'dev.achat.reminders.more'}]
  for (const one of [{}, ...others]) await get(at(one))
  for (const one of [{person: '@you:x'}, {server: 'two'}, ...others]) expect(await kept(at(one)), JSON.stringify(one)).toBeNull()
  expect(tell).not.toHaveBeenCalled()
})

it('takes the copy if the server lets it wait, and keeps what still comes', async () => {
  answer = says(FIRST)
  await get()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const {promise, resolve} = Promise.withResolvers<Response>()
  answer = () => promise
  const told = vi.fn()
  const asking = get().then(told)
  await vi.advanceTimersByTimeAsync(11_000)
  expect(told).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  await asking
  expect(told.mock.lastCall![0][1]).toBe(FIRST)
  expect(tell).toHaveBeenCalledTimes(1)
  resolve(new Response(SECOND))
  await settle()
  expect(await kept()).toBe(SECOND)
})

it('gives none to a request that was given up', async () => {
  answer = says(FIRST)
  await get()
  answer = offline
  const given = new AbortController()
  given.abort()
  await expect(get(at(), {signal: given.signal})).rejects.toThrow()
  expect(tell).not.toHaveBeenCalled()
})

it('leaves nothing after signing out', async () => {
  answer = says(FIRST)
  await get()
  await forgetListCopies()
  expect(await caches.keys()).toEqual([])
  expect(await kept()).toBeNull()
})

it('goes on without if the browser’s storage fails or never answers', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const open of [async () => { throw new Error('no') }, () => new Promise(() => {})]) {
    vi.stubGlobal('caches', {open})
    answer = says(FIRST)
    expect((await get())[1]).toBe(FIRST)
  }
})

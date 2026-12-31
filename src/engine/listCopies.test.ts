import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {forgetListCopies, keepListCopies} from './listCopies'

const at = (type = 'dev.achat.reminders', person = '@me:x') => `https://one.example/_matrix/client/v3/user/${encodeURIComponent(person)}/account_data/${type}`
const [FIRST, SECOND] = ['{"encrypted":{"k":{"ciphertext":"one"}}}', '{"encrypted":{"k":{"ciphertext":"two"}}}']
const offline = async () => { throw new TypeError('Failed to fetch') }
const says = (text: string, status = 200) => async () => new Response(text, {status})
let answer: (request: Request) => Promise<Response>
let fetching: typeof fetch
let stored: Map<string, Map<string, Response>>
const tell = vi.fn()
const settle = () => new Promise(resolve => setTimeout(resolve))
const get = async (url = at()) => {
  const response = await fetching(url)
  await settle() // it's kept a moment later
  return [response.status, await response.text(), response.url]
}
const save = async (body: string) => {
  const {ok} = await fetching(new Request(at(), {method: 'PUT', body}))
  await settle()
  return ok
}
beforeEach(() => {
  stored = new Map()
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      const kept = stored.get(name) ?? new Map<string, Response>()
      stored.set(name, kept)
      return {put: async (key: string, response: Response) => void kept.set(key, response), match: async (key: string) => kept.get(key)?.clone(), delete: async (key: string) => kept.delete(key)}
    },
    delete: async (name: string) => stored.delete(name),
  })
  tell.mockClear()
  fetching = keepListCopies((async (input: Request | string) => answer(new Request(input))) as typeof fetch, tell)
})
afterEach(() => {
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
  expect((await get())[1]).toBe(FIRST)
  answer = async request => new Response(await request.text() === SECOND ? '{}' : 'It came empty', {status: 200})
  expect(await save(SECOND)).toBe(true)
  answer = offline
  expect((await get())[1]).toBe(SECOND)
})

it('forgets it once the server has none, and not for another error', async () => {
  answer = says(FIRST)
  await get()
  answer = says('{"errcode":"M_UNKNOWN"}', 502)
  expect((await get())[0]).toBe(502)
  answer = offline
  expect((await get())[1]).toBe(FIRST)
  answer = says('{"errcode":"M_NOT_FOUND"}', 404)
  expect((await get())[0]).toBe(404)
  answer = offline
  await expect(get()).rejects.toThrow('Failed')
})

it('is for each person apart, and for no other entry', async () => {
  answer = says(FIRST)
  for (const url of [at(), at('m.direct'), at('dev.achat.reminders.more')]) await get(url)
  answer = offline
  for (const url of [at('dev.achat.reminders', '@you:x'), at('m.direct'), at('dev.achat.reminders.more')]) await expect(get(url), url).rejects.toThrow('Failed')
  expect(tell).not.toHaveBeenCalled()
})

it('leaves nothing after signing out', async () => {
  answer = says(FIRST)
  await get()
  await forgetListCopies()
  expect(stored.size).toBe(0)
  answer = offline
  await expect(get()).rejects.toThrow('Failed')
})

it('goes on without if the browser’s storage fails or never answers', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const open of [async () => { throw new Error('no') }, () => new Promise(() => {})]) {
    vi.stubGlobal('caches', {open})
    answer = says(FIRST)
    expect((await get())[1]).toBe(FIRST)
  }
})

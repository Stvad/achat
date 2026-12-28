import {IDBFactory} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {kept, rescueRenewals} from './renewals'

const ENDPOINT = 'https://auth.example/oauth2/token'
const form = (fields: Record<string, string>) => new Request(ENDPOINT, {method: 'POST', body: new URLSearchParams(fields)})
const renewal = (token: string) => form({grant_type: 'refresh_token', refresh_token: token, client_id: 'achat'})
const refused = () => Response.json({error: 'invalid_grant'}, {status: 400})
const given = (token: string) => () => Response.json({access_token: `access-${token}`, refresh_token: token})
/** A login server that takes these, each with the next of its answers. */
const server = (answers: Record<string, (() => Response)[]>) => {
  const asked: string[] = []
  const send = vi.fn<typeof fetch>(async input => {
    const token = new URLSearchParams(await (input as Request).text()).get('refresh_token') ?? ''
    asked.push(token)
    const mine = answers[token] ?? []
    return (mine.length > 1 ? mine.shift()! : mine[0] ?? refused)()
  })
  return {send, asked}
}
const storage = (before: typeof kept.before = async () => undefined) => ({before: vi.fn(before), keep: vi.fn(async () => {})})

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('tries the token from before when the server has ended the newest', async () => {
  const {send, asked} = server({A: [given('B'), given('C')]})
  const disk = storage()
  const renew = rescueRenewals(send, disk)
  expect(await (await renew(renewal('A'))).json()).toMatchObject({refresh_token: 'B'})
  expect(disk.keep, 'also for after a start').toHaveBeenCalledWith({of: 'B', refresh_token: 'A'})
  expect(await (await renew(renewal('B'))).json(), 'the engine goes on with it').toMatchObject({refresh_token: 'C'})
  expect(disk.keep).toHaveBeenLastCalledWith({of: 'C', refresh_token: 'A'})
  expect(asked).toEqual(['A', 'B', 'A'])
})

it('goes by what’s on this device after a start', async () => {
  const {send, asked} = server({A: [given('C')]})
  expect(await (await rescueRenewals(send, storage(async token => (token === 'B' ? 'A' : undefined)))(renewal('B'))).json()).toMatchObject({refresh_token: 'C'})
  expect(asked).toEqual(['B', 'A'])
})

it('says that it’s refused only if neither works, or there’s none before', async () => {
  for (const before of ['A', undefined]) {
    const {send, asked} = server({})
    const answer = await rescueRenewals(send, storage(async () => before))(renewal('B'))
    expect(answer.status).toBe(400)
    expect(await answer.json()).toEqual({error: 'invalid_grant'})
    expect(asked).toEqual(before ? ['B', 'A'] : ['B'])
  }
})

it('is a failure like any other, and no refusal, if the one before can’t be tried now', async () => {
  for (const [status, text] of [[502, ''], [429, '{}'], [400, '{'], [400, '{"error":"invalid_client"}']] as const) {
    const {send} = server({A: [() => new Response(text, {status})]})
    const answer = await rescueRenewals(send, storage(async () => 'A'))(renewal('B'))
    expect([answer.status, await answer.text()]).toEqual([status, text])
  }
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(refused()).mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await expect(rescueRenewals(send, storage(async () => 'A'))(renewal('B'))).rejects.toThrow('Failed to fetch')
})

it('nor if the storage fails or never answers, because then nobody knows', async () => {
  await expect(rescueRenewals(server({}).send, storage(async () => { throw new Error('no storage') }))(renewal('B'))).rejects.toThrow('no storage')
  vi.useFakeTimers()
  const answer = rescueRenewals(server({}).send, storage(() => new Promise(() => {})))(renewal('B'))
  const failed = expect(answer).rejects.toThrow('storage doesn’t answer')
  await vi.advanceTimersByTimeAsync(3000)
  await failed
})

it('hands over a new login even if the one before can’t be kept', async () => {
  vi.useFakeTimers()
  const answer = rescueRenewals(server({A: [given('B')]}).send, {before: async () => undefined, keep: () => new Promise(() => {})})(renewal('A'))
  await vi.advanceTimersByTimeAsync(3000)
  expect(await (await answer).json()).toMatchObject({refresh_token: 'B'})
})

it('passes everything else on just as it is', async () => {
  const send = vi.fn<typeof fetch>(async () => refused())
  const disk = storage(async () => 'A')
  const guarded = rescueRenewals(send, disk)
  const signal = new AbortController().signal
  const requests: [RequestInfo, RequestInit?][] = [
    [form({grant_type: 'authorization_code', code: 'x'})],
    [new Request('https://hs.example/_matrix/client/v3/sync', {method: 'POST', body: '{"refresh_token":"B"}', signal})],
    ['https://hs.example/_matrix/client/versions', {signal}],
  ]
  for (const [input, init] of requests) {
    await guarded(input, init)
    expect(send.mock.lastCall![0], 'the very same: WebKit loses the signal of a copy').toBe(input)
    expect(send.mock.lastCall![1]).toBe(init)
  }
  expect(send).toHaveBeenCalledTimes(requests.length)
  expect(disk.before).not.toHaveBeenCalled()
})

it('keeps it on this device only beside a login, and finds it only for that', async () => {
  expect(await kept.before('B')).toBeUndefined()
  await kept.keep({of: 'B', refresh_token: 'A'})
  expect(await indexedDB.databases(), 'the engine makes it').toEqual([])
  await new Promise<void>(resolve => {
    const opening = indexedDB.open('achat-session', 1)
    opening.onupgradeneeded = () => void opening.result.createObjectStore('session')
    opening.onsuccess = () => {
      opening.result.close()
      resolve()
    }
  })
  await kept.keep({of: 'B', refresh_token: 'A'})
  expect(await kept.before('B')).toBe('A')
  expect(await kept.before('C')).toBeUndefined()
})

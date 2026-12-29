import {expect, it, vi} from 'vitest'
import {rescueRenewals as rescue} from './renewals'
import type {SavedSession, Tokens} from './savedSession'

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
const nothing = async () => undefined
/** `newer` is what the service worker has saved meanwhile. */
const rescueRenewals = (send: typeof fetch, before: SavedSession['before'], newer: SavedSession['newer'] = nothing, hold = async () => () => {}) => rescue(send, {before, newer}, hold)

it('tries the token from before when the server has ended the newest', async () => {
  const {send, asked} = server({A: [given('B'), given('C')]})
  const {fetch: renew, latest} = rescueRenewals(send, nothing)
  expect(await (await renew(renewal('A'))).json()).toMatchObject({refresh_token: 'B'})
  expect(latest(), 'also for after a start').toEqual({of: 'B', refresh_token: 'A'})
  expect(await (await renew(renewal('B'))).json(), 'the engine goes on with it').toMatchObject({refresh_token: 'C'})
  expect(latest()).toEqual({of: 'C', refresh_token: 'A'})
  expect(asked).toEqual(['A', 'B', 'A'])
})

it('goes by what’s on this device after a start', async () => {
  const {send, asked} = server({A: [given('C')]})
  expect(await (await rescueRenewals(send, async token => (token === 'B' ? 'A' : undefined)).fetch(renewal('B'))).json()).toMatchObject({refresh_token: 'C'})
  expect(asked).toEqual(['B', 'A'])
})

it('says that it’s refused only if neither works, or there’s none before', async () => {
  for (const before of ['A', undefined]) {
    const {send, asked} = server({})
    const answer = await rescueRenewals(send, async () => before).fetch(renewal('B'))
    expect(answer.status).toBe(400)
    expect(await answer.json()).toEqual({error: 'invalid_grant'})
    expect(asked).toEqual(before ? ['B', 'A'] : ['B'])
  }
})

it('is a failure like any other, and no refusal, if the one before can’t be tried now', async () => {
  for (const [status, text] of [[502, ''], [429, '{}'], [400, '{'], [400, '{"error":"invalid_client"}']] as const) {
    const {send} = server({A: [() => new Response(text, {status})]})
    const answer = await rescueRenewals(send, async () => 'A').fetch(renewal('B'))
    expect([answer.status, await answer.text()]).toEqual([status, text])
  }
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(refused()).mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await expect(rescueRenewals(send, async () => 'A').fetch(renewal('B'))).rejects.toThrow('Failed to fetch')
})

it('nor if the storage fails, because then nobody knows', async () => {
  await expect(rescueRenewals(server({}).send, async () => { throw new Error('no storage') }).fetch(renewal('B'))).rejects.toThrow('no storage')
})

it('uses a new login only once it’s on this device, and lets everything else go on meanwhile', async () => {
  vi.useFakeTimers()
  const {send} = server({A: [given('B')], B: [given('C')]})
  const {fetch: renewed, isSaved} = rescueRenewals(send, nothing)
  const using = (access: string) => {
    const seen = {isOut: false}
    void renewed(new Request('https://hs.example/sync', {headers: {authorization: `Bearer ${access}`}})).then(() => { seen.isOut = true })
    return seen
  }
  await renewed(renewal('A'))
  const [mine, old] = [using('access-B'), using('access-A')]
  await vi.advanceTimersByTimeAsync(5000)
  isSaved('…"refresh_token":"A"…')
  await vi.advanceTimersByTimeAsync(0)
  expect([mine.isOut, old.isOut]).toEqual([false, true])
  isSaved('…"refresh_token":"B"…')
  await vi.advanceTimersByTimeAsync(0)
  expect(mine.isOut).toBe(true)

  await renewed(renewal('B'))
  const never = using('access-C')
  await vi.advanceTimersByTimeAsync(9900)
  expect(never.isOut).toBe(false)
  await vi.advanceTimersByTimeAsync(200)
  expect(never.isOut, 'a storage that doesn’t work must not keep achat from working').toBe(true)
  vi.useRealTimers()
})

it('passes everything else on just as it is', async () => {
  const send = vi.fn<typeof fetch>(async () => refused())
  const before = vi.fn(async () => 'A')
  const {fetch: guarded} = rescueRenewals(send, before)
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
  expect(before).not.toHaveBeenCalled()
})

const FRESH: Tokens = {access_token: 'access-N', refresh_token: 'N'}
it('takes the login that the service worker has saved meanwhile, and asks no server', async () => {
  const {send, asked} = server({})
  const answer = await rescueRenewals(send, nothing, async token => (token === 'A' ? FRESH : undefined)).fetch(renewal('A'))
  expect([answer.url, await answer.json()]).toEqual([ENDPOINT, {...FRESH, token_type: 'Bearer'}])
  expect(asked).toEqual([])
})

it('looks once more before a refusal counts, and that’s a failure if the storage doesn’t say', async () => {
  const newer = vi.fn<SavedSession['newer']>().mockResolvedValueOnce(undefined).mockResolvedValueOnce(FRESH)
  expect(await (await rescueRenewals(server({}).send, nothing, newer).fetch(renewal('A'))).json()).toMatchObject({refresh_token: 'N'})
  const fails = async () => { throw new Error('no storage') }
  await expect(rescueRenewals(server({}).send, nothing, fails).fetch(renewal('A'))).rejects.toThrow('no storage')
  expect(await (await rescueRenewals(server({A: [given('B')]}).send, nothing, fails).fetch(renewal('A'))).json(), 'a login that works needs no storage').toMatchObject({refresh_token: 'B'})
})

it('doesn’t give the login back in the middle of renewing it, when the one before is saved just then', async () => {
  const letGo = vi.fn()
  const {promise: answered, resolve: answer} = Promise.withResolvers<Response>()
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(given('B')()).mockReturnValueOnce(answered)
  const {fetch: renew, isSaved} = rescueRenewals(send, nothing, nothing, async () => letGo)
  await renew(renewal('A'))
  const renewing = renew(renewal('B'))
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  isSaved('…"refresh_token":"B"…')
  expect(letGo).not.toHaveBeenCalled()
  answer(given('C')())
  expect(await (await renewing).json()).toMatchObject({refresh_token: 'C'})
  isSaved('…"refresh_token":"C"…')
  expect(letGo).toHaveBeenCalledOnce()
})

it('renews again after one that failed', async () => {
  const {send} = server({A: [given('B')]})
  const {fetch: renew} = rescueRenewals(vi.fn(send).mockRejectedValueOnce(new TypeError('Failed to fetch')), nothing)
  await expect(renew(renewal('A'))).rejects.toThrow('Failed to fetch')
  expect(await (await renew(renewal('A'))).json()).toMatchObject({refresh_token: 'B'})
})

it('renews one after the other, and holds the login only once', async () => {
  const letGo = vi.fn()
  const hold = vi.fn(async () => letGo)
  const {send, asked} = server({A: [() => new Response(null, {status: 502})], B: [given('C')]})
  const {fetch: renew, isSaved} = rescueRenewals(send, nothing, nothing, hold)
  await Promise.all([renew(renewal('A')), renew(renewal('B'))])
  expect(asked).toEqual(['A', 'B'])
  isSaved('…"refresh_token":"C"…')
  expect(letGo.mock.calls.length).toBe(hold.mock.calls.length)
})

it('holds the login until the new one is on the device, however long that takes, and otherwise only while it asks', async () => {
  const letGo = vi.fn()
  const hold = vi.fn(async () => letGo)
  const {send} = server({A: [() => new Response(null, {status: 502}), given('B')], B: [given('C')]})
  const {fetch: renew, isSaved} = rescueRenewals(async (...sent) => {
    expect(letGo.mock.calls.length, 'not while it asks').toBe(hold.mock.calls.length - 1)
    return send(...sent)
  }, nothing, nothing, hold)
  await renew(renewal('A'))
  expect([hold.mock.calls.length, letGo.mock.calls.length]).toEqual([1, 1])
  await renew(renewal('A'))
  isSaved('…"refresh_token":"A"…')
  expect(letGo).toHaveBeenCalledTimes(1)
  await renew(renewal('B')) // it was never saved, and is still held
  expect(hold).toHaveBeenCalledTimes(2)
  isSaved('…"refresh_token":"B"…')
  expect(letGo).toHaveBeenCalledTimes(1)
  isSaved('…"refresh_token":"C"…')
  expect(letGo).toHaveBeenCalledTimes(2)
})

import {expect, it, vi} from 'vitest'
import {renewFromDevice, type Keeper} from './renewals'
import type {SavedSession} from './savedSession'

const ENDPOINT = 'https://auth.example/oauth2/token'
const form = (fields: Record<string, string>) => new Request(ENDPOINT, {method: 'POST', body: new URLSearchParams(fields)})
const renewal = (token: string) => form({grant_type: 'refresh_token', refresh_token: token, client_id: 'achat'})
const WHOSE = {account: 'x', userId: '@me:x', deviceId: 'D1'}
type Answer = Awaited<ReturnType<Keeper['newer']>>
/** `answers` are the keeper's, one after the other. */
const start = (answers: (Answer | Error)[] = [], over: Partial<SavedSession> = {}) => {
  const newer = vi.fn<Keeper['newer']>(async () => {
    const next = answers.shift()!
    if (next instanceof Error) throw next
    return next
  })
  const saved = {accountOf: async () => WHOSE, gave: vi.fn(), putBack: vi.fn(async () => true), ...over}
  const send = vi.fn<typeof fetch>(async () => Response.json({}))
  const keepLogin = vi.fn(() => ({newer}))
  return {send, newer, saved, keepLogin, fetch: renewFromDevice(send, keepLogin, Promise.resolve(saved as unknown as SavedSession))}
}

it('gives the engine the login that’s on the device as the answer to its renewal', async () => {
  const {fetch, newer, send, saved, keepLogin} = start([{token: 'access', refresh: 'B'}])
  const answer = await fetch(renewal('A'))
  expect([answer.status, answer.url]).toEqual([200, ENDPOINT])
  expect(await answer.json()).toEqual({access_token: 'access', refresh_token: 'B', token_type: 'Bearer'})
  expect(newer).toHaveBeenCalledExactlyOnceWith({...WHOSE, had: 'A', endpoint: ENDPOINT})
  expect(saved.gave).toHaveBeenCalledExactlyOnceWith('B', WHOSE)
  expect(keepLogin).toHaveBeenCalledExactlyOnceWith({send, withinMs: expect.any(Number) as number})
  expect(send, 'only the keeper asks the server').not.toHaveBeenCalled()
})

it('says that it’s refused only if the server has refused it', async () => {
  const answer = await start([{why: 'not renewed', isOver: true}]).fetch(renewal('A'))
  expect([answer.status, await answer.json()]).toEqual([400, {error: 'invalid_grant'}])
  for (const failure of [new Error('no storage'), {why: 'achat is open'}]) await expect(start([failure]).fetch(renewal('A'))).rejects.toThrow()
  await expect(start([], {accountOf: async () => { throw new TypeError('not saved yet') }}).fetch(renewal('A'))).rejects.toThrow('not saved yet')
})

it('puts the login back if the browser has lost it, once, and it’s no refusal if there’s none', async () => {
  const lost = {why: 'signed out'}
  const found = start([lost, {token: 'access', refresh: 'B'}])
  expect((await found.fetch(renewal('A'))).status).toBe(200)
  expect(found.saved.putBack).toHaveBeenCalledTimes(1)
  await expect(start([lost, lost]).fetch(renewal('A'))).rejects.toThrow('signed out')
  const none = start([lost], {putBack: async () => false})
  await expect(none.fetch(renewal('A'))).rejects.toThrow('signed out')
  expect(none.newer).toHaveBeenCalledTimes(1)
})

it('passes everything else on just as it is', async () => {
  const {fetch, send, newer} = start()
  const signal = new AbortController().signal
  const requests: [RequestInfo, RequestInit?][] = [
    [form({grant_type: 'authorization_code', code: 'x'})],
    [new Request('https://hs.example/_matrix/client/v3/sync', {method: 'POST', body: '{"refresh_token":"B"}', signal})],
    ['https://hs.example/_matrix/client/versions', {signal}],
  ]
  for (const [input, init] of requests) {
    await fetch(input, init)
    expect(send.mock.lastCall![0], 'the very same: WebKit loses the signal of a copy').toBe(input)
    expect(send.mock.lastCall![1]).toBe(init)
  }
  expect(newer).not.toHaveBeenCalled()
})

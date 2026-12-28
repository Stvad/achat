import {IDBFactory} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {renewalBefore, rescueRenewals} from './renewals'

const ENDPOINT = 'https://auth.example/oauth2/token'
const renewal = (token: string, over: RequestInit = {}) => new Request(ENDPOINT, {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: token, client_id: 'achat'}), ...over})
const refused = () => Response.json({error: 'invalid_grant'}, {status: 400})
const given = (token: string) => Response.json({access_token: `access-${token}`, refresh_token: token})
/** A login server that takes these, each for the next answer. */
const server = (answers: Record<string, () => Response>) => {
  const asked: string[] = []
  const send = vi.fn<typeof fetch>(async input => {
    const token = new URLSearchParams(await (input as Request).text()).get('refresh_token') ?? ''
    asked.push(token)
    return (answers[token] ?? refused)()
  })
  return {send, asked}
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => void vi.unstubAllGlobals())

it('tries the token from before when the server has ended the newest', async () => {
  const {send, asked} = server({A: () => given('B')})
  const renew = rescueRenewals(send, async () => undefined)
  expect(await (await renew(renewal('A'))).json()).toMatchObject({refresh_token: 'B'})
  const answer = await renew(renewal('B'))
  expect(answer.ok).toBe(true)
  expect(await answer.json(), 'the engine goes on with it').toMatchObject({refresh_token: 'B'})
  expect(asked).toEqual(['A', 'B', 'A'])
})

it('goes by what the service worker left after a start', async () => {
  const {send, asked} = server({A: () => given('C')})
  const answer = await rescueRenewals(send, async token => (token === 'B' ? 'A' : undefined))(renewal('B'))
  expect(await answer.json()).toMatchObject({refresh_token: 'C'})
  expect(asked).toEqual(['B', 'A'])
})

it('says that it’s refused if neither works, or if there’s none before, and tries only once', async () => {
  for (const before of [async () => 'A', async () => undefined, async () => { throw new Error('no storage') }]) {
    const {send, asked} = server({})
    const answer = await rescueRenewals(send, before)(renewal('B'))
    expect(answer.status).toBe(400)
    expect(await answer.json()).toEqual({error: 'invalid_grant'})
    expect(asked.length).toBeLessThanOrEqual(2)
  }
})

it('isn’t held up by storage that never answers', async () => {
  vi.useFakeTimers()
  const answer = rescueRenewals(server({}).send, () => new Promise(() => {}))(renewal('B'))
  await vi.advanceTimersByTimeAsync(2000)
  expect((await answer).status).toBe(400)
  vi.useRealTimers()
})

it('leaves everything else as it is: other failures, other requests', async () => {
  const before = vi.fn(async () => 'A')
  for (const answer of [() => new Response('busy', {status: 503}), () => Response.json({error: 'invalid_client'}, {status: 400}), () => new Response('{', {status: 400})]) {
    const {send, asked} = server({B: answer})
    expect((await rescueRenewals(send, before)(renewal('B'))).status).toBe(answer().status)
    expect(asked).toEqual(['B'])
  }
  const send = vi.fn<typeof fetch>(async () => refused())
  await rescueRenewals(send, before)(new Request(ENDPOINT, {method: 'POST', body: new URLSearchParams({grant_type: 'authorization_code', code: 'x'})}))
  await rescueRenewals(send, before)('https://hs.example/_matrix/client/v3/sync', {method: 'POST', body: '{"refresh_token":"B"}'})
  expect(send).toHaveBeenCalledTimes(2)
  expect(before).not.toHaveBeenCalled()
})

it('finds what the service worker left only for the login that it belongs to, and makes nothing', async () => {
  await expect(renewalBefore('B')).rejects.toThrow()
  expect(await indexedDB.databases()).toEqual([])
  await new Promise<void>(resolve => {
    const opening = indexedDB.open('achat-session', 1)
    opening.onupgradeneeded = () => { opening.result.createObjectStore('session').put({of: 'B', access_token: 'x', refresh_token: 'A'}, 'before') }
    opening.onsuccess = () => {
      opening.result.close()
      resolve()
    }
  })
  expect(await renewalBefore('B')).toBe('A')
  expect(await renewalBefore('C')).toBeUndefined()
})

import {afterEach, expect, it, vi} from 'vitest'
import {sayWhatIsUsed} from './usedLogin'

afterEach(() => vi.unstubAllGlobals())

const setUp = () => {
  const held = new Set<string>()
  const all: string[] = []
  vi.stubGlobal('navigator', {locks: {request: async (name: string, _: unknown, act: () => Promise<void>) => {
    held.add(name)
    all.push(name)
    await act().finally(() => held.delete(name))
  }}})
  const send = vi.fn<typeof fetch>(async () => new Response('{}'))
  const guarded = sayWhatIsUsed(send)
  return {held, all, send, ask: (token: string, path = '/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=1') =>
    guarded(new Request(`https://hs.example${path}`, {method: 'POST', headers: {authorization: `Bearer ${token}`}}))}
}

it('says which access token the homeserver took last, and not the token itself', async () => {
  const {held, ask} = setUp()
  await ask('one')
  await vi.waitFor(() => expect(held.size).toBe(1))
  const [first] = held
  expect(first).toMatch(/^achat-used:[0-9a-f]{64}$/)
  await ask('two')
  await vi.waitFor(() => expect([held.size, held.has(first!)]).toEqual([1, false]))
})

it('says nothing before the answer, of one that was refused, or of a request that may not need it', async () => {
  const {all, send, ask} = setUp()
  const {promise, resolve} = Promise.withResolvers<Response>()
  send.mockReturnValueOnce(promise)
  const asking = ask('refused')
  await ask('not looked at', '/_matrix/client/versions')
  await ask('taken')
  await vi.waitFor(() => expect(all).toHaveLength(1))
  resolve(new Response('{}', {status: 401}))
  await asking
  await ask('taken, too')
  await vi.waitFor(() => expect(all).toHaveLength(2)) // the others would have come before
})

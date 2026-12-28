import {afterEach, expect, it, vi} from 'vitest'
import {answerOnlineAsks} from './onlineAsks'

const SERVER = 'https://hs.example/_matrix/client'
const ONLINE = encodeURIComponent('{"presence":{"types":["m.presence"]},"account_data":{"types":[]},"room":{"rooms":[]}}')
const setUp = () => {
  const send = vi.fn<typeof fetch>(async () => new Response('from the server'))
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  return {send, said, ask: answerOnlineAsks(send)}
}
afterEach(() => void vi.restoreAllMocks())

it('answers itself when the engine asks who’s online, and gives no position that could be used', async () => {
  const {send, said, ask} = setUp()
  for (const query of ['timeout=30000', 'since=s1_2_3&timeout=30000', 'since=s1_2_3']) {
    const answer = await ask(new Request(`${SERVER}/v3/sync?${query}&filter=${ONLINE}`))
    expect(answer.ok, query).toBe(true)
    expect(answer.url, 'the engine crashes without an address').toMatch(/^https:\/\/hs\.example\/.*sync\?/)
    expect(await answer.json()).toEqual({next_batch: expect.stringMatching(/^[a-z-]+$/)})
  }
  expect(send).not.toHaveBeenCalled()
  expect(said).not.toHaveBeenCalled()
})

it('refuses anything else that asks there from a position, or for one, and says so', async () => {
  const {send, said, ask} = setUp()
  const more = encodeURIComponent('{"presence":{"types":["m.presence"]},"account_data":{},"room":{"rooms":[]}}')
  const all = ['v3/sync?since=s1', 'v3/sync?since=', 'v3/sync?timeout=30000&filter=5', `v3/sync?since=s1&filter=${more}`, 'v4/sync?timeout=30000', 'r0/sync?since=s1', `unstable/org.example/sync?since=s1&filter=${ONLINE}`]
  for (const path of all) {
    const answer = await ask(`${SERVER}/${path}`)
    expect(answer.ok, path).toBe(false)
    expect(answer.url, path).not.toBe('')
  }
  expect(send).not.toHaveBeenCalled()
  expect(said).toHaveBeenCalledTimes(all.length)
  expect(said).toHaveBeenLastCalledWith(expect.stringMatching(/^achat refused a sync that could lose keys/))
})

it('lets everything else through as it is', async () => {
  const {send, ask} = setUp()
  const requests = [
    new Request(`${SERVER}/v3/sync?timeout=0&filter=${ONLINE}`), // without a position nothing is deleted
    new Request(`${SERVER}/unstable/org.matrix.simplified_msc3575/sync?timeout=30000&pos=1/s1`, {method: 'POST', body: '{}'}),
    new Request(`${SERVER}/v3/rooms/!a:x/messages?since=1`),
  ]
  for (const request of requests) {
    expect(await (await ask(request)).text()).toBe('from the server')
    expect(send).toHaveBeenLastCalledWith(request, undefined)
  }
})

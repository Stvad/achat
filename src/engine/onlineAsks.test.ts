import {expect, it, vi} from 'vitest'
import {answerOnlineAsks} from './onlineAsks'

const SERVER = 'https://hs.example/_matrix/client'
const setUp = () => {
  const send = vi.fn<typeof fetch>(async () => new Response('from the server'))
  return {send, ask: answerOnlineAsks(send)}
}

it('answers itself when the engine asks who’s online, and gives no position that could be used', async () => {
  const {send, ask} = setUp()
  for (const query of ['timeout=30000&filter={}', 'since=s1_2_3&timeout=30000', 'since=s1_2_3', 'since=']) {
    const answer = await ask(new Request(`${SERVER}/v3/sync?${query}`))
    expect(answer.ok, query).toBe(true)
    expect(answer.url, 'the engine crashes without an address').toMatch(/^https:\/\/hs\.example\/.*sync\?/)
    expect(await answer.json()).toEqual({next_batch: expect.stringMatching(/^[a-z-]+$/)})
  }
  for (const path of ['r0/sync?since=s1', 'v4/sync?since=s1', 'v4/sync?timeout=30000', 'unstable/org.example/sync?since=s1']) {
    expect(await (await ask(`${SERVER}/${path}`)).json(), path).toHaveProperty('next_batch')
  }
  expect(send).not.toHaveBeenCalled()
})

it('lets everything else through as it is', async () => {
  const {send, ask} = setUp()
  const requests = [
    new Request(`${SERVER}/v3/sync?timeout=0&filter={}`), // for the types of account data: without a position, nothing is deleted
    new Request(`${SERVER}/unstable/org.matrix.simplified_msc3575/sync?timeout=30000&pos=1/s1`, {method: 'POST', body: '{}'}),
    new Request(`${SERVER}/v3/rooms/!a:x/messages?since=1`),
  ]
  for (const request of requests) {
    expect(await (await ask(request)).text()).toBe('from the server')
    expect(send).toHaveBeenLastCalledWith(request, undefined)
  }
})

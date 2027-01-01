// @vitest-environment node
// (a request can be read only once there, as in browsers)
import {afterEach, expect, it, vi} from 'vitest'
import {sayWhoMayHaveChanged} from './firstNews'
import {brakeSyncs} from './syncBrake'

const CLIENT = 'https://hs.example/_matrix/client'
const SYNC = `${CLIENT}/unstable/org.matrix.simplified_msc3575/sync`
const NEWS = {pos: '1', rooms: {}, extensions: {to_device: {next_batch: '7', events: []}, e2ee: {device_lists: {changed: ['@carol:x'], left: ['@dan:x']}, device_one_time_keys_count: {signed_curve25519: 50}}}}
const setUp = (answer: () => Response | Promise<Response> = () => Response.json(NEWS)) => {
  const send = vi.fn<typeof fetch>(async input => (String(input instanceof Request ? input.url : input).includes('/sync') ? answer() : Response.json({device_keys: {'@stranger:x': {}}})))
  const ask = sayWhoMayHaveChanged(send)
  return {
    send,
    lookAt: (...ids: string[]) => ask(new Request(`${CLIENT}/v3/keys/query`, {method: 'POST', body: JSON.stringify({device_keys: Object.fromEntries(ids.map(id => [id, []]))})})),
    sync: (query = '', extensions: object = {e2ee: {enabled: true}}) => ask(new Request(`${SYNC}?timeout=0${query}`, {method: 'POST', body: JSON.stringify({conn_id: 'encryption', extensions})})),
  }
}
type News = typeof NEWS
afterEach(() => void vi.useRealTimers())
const changedIn = async (answer: Response) => (await answer.json() as News).extensions.e2ee.device_lists.changed

it('says that everybody may have changed whose keys were asked for before the first news, and leaves the rest as it is', async () => {
  const {lookAt, sync} = setUp()
  await lookAt('@alice:x', '@bob:x')
  await lookAt('@carol:x')
  const answer = await sync()
  expect(answer.url, 'the engine crashes without an address').toContain('/sync?')
  const news = await answer.json() as News
  expect(news.extensions.e2ee.device_lists.changed.toSorted()).toEqual(['@alice:x', '@bob:x', '@carol:x'])
  news.extensions.e2ee.device_lists.changed = ['@carol:x']
  expect(news).toEqual(NEWS)
})

it('counts who is asked about while the first news are on their way', async () => {
  const {promise, resolve} = Promise.withResolvers<Response>()
  const {lookAt, sync} = setUp(() => promise)
  const answer = sync()
  await lookAt('@alice:x')
  resolve(Response.json(NEWS))
  expect(await changedIn(await answer)).toContain('@alice:x')
})

it('does it again whenever the engine begins anew, and each time only for those asked about since', async () => {
  const {lookAt, sync} = setUp()
  await lookAt('@alice:x')
  await sync()
  await lookAt('@bob:x')
  expect(await changedIn(await sync())).toEqual(['@carol:x', '@bob:x'])
})

it('says it with the next ones if the first news don’t come, or not to their end', async () => {
  const cutOff = () => new Response(new ReadableStream({start: body => {
    body.enqueue(new TextEncoder().encode('{"pos":"1",'))
    body.error(new TypeError('cut off'))
  }}))
  const answers = [() => { throw new TypeError('no connection') }, () => Response.json({errcode: 'M_UNKNOWN'}, {status: 500}), cutOff, () => Response.json(NEWS)]
  const {lookAt, sync} = setUp(() => answers.shift()!())
  await lookAt('@alice:x')
  await expect(sync()).rejects.toThrow('no connection')
  expect((await sync()).status).toBe(500)
  await expect(sync().then(answer => answer.text())).rejects.toThrow('cut off')
  expect(await changedIn(await sync())).toContain('@alice:x')
})

it('says it also where the server says nothing about devices', async () => {
  const {lookAt, sync} = setUp(() => Response.json({pos: '1', rooms: {}, extensions: {}}))
  await lookAt('@alice:x')
  expect(await (await sync()).json()).toEqual({pos: '1', rooms: {}, extensions: {e2ee: {device_lists: {changed: ['@alice:x']}}}})
})

it.each([
  ['with a position, which tell of every change since', '&pos=1', {e2ee: {enabled: true}}, Response.json(NEWS)],
  ['about rooms only', '', {}, Response.json(NEWS)],
  ['that make no sense', '', {e2ee: {enabled: true}}, new Response('<html>')],
])('hands on news as they are %s', async (_, query, extensions, given) => {
  const {lookAt, sync} = setUp(() => given)
  await lookAt('@alice:x')
  expect(await sync(query, extensions)).toBe(given)
})

it('lets each request out as it is', async () => {
  const {send, lookAt, sync} = setUp()
  await lookAt('@alice:x')
  await sync()
  const [query, news] = send.mock.calls.map(([input]) => input as Request)
  expect([await query!.json(), await news!.json()]).toEqual([{device_keys: {'@alice:x': []}}, {conn_id: 'encryption', extensions: {e2ee: {enabled: true}}}])
})

it('lets first news take longer than the time limit for syncs, as long as more of them comes in', async () => {
  vi.useFakeTimers()
  const text = JSON.stringify(NEWS)
  const slowly: typeof fetch = async input => new Response(new ReadableStream({start: async body => {
    const {signal} = input as Request
    for (let at = 0; at < text.length; at += 40) {
      await new Promise(resolve => { setTimeout(resolve, 20_000) })
      if (signal.aborted) return body.error(signal.reason)
      body.enqueue(new TextEncoder().encode(text.slice(at, at + 40)))
    }
    body.close()
  }}))
  vi.stubGlobal('addEventListener', () => {})
  const ask = sayWhoMayHaveChanged(brakeSyncs(slowly, () => {}))
  const news = ask(new Request(`${SYNC}?timeout=0`, {method: 'POST', body: JSON.stringify({conn_id: 'encryption', extensions: {e2ee: {enabled: true}}})})).then(answer => answer.json())
  news.catch(() => {}) // looked at below
  await vi.advanceTimersByTimeAsync(20_000 * (Math.ceil(text.length / 40) + 1))
  expect(text.length, 'or it takes less than a minute').toBeGreaterThan(160)
  await expect(news).resolves.toEqual(NEWS)
  vi.unstubAllGlobals()
})

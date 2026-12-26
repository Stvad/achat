import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {brakeSyncs, type SyncState} from './syncBrake'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const setUp = () => {
  const sent: string[] = []
  const told: SyncState[] = []
  const server = {status: 200, takes: 10}
  const fetch = brakeSyncs(async input => {
    sent.push(new URL(input instanceof Request ? input.url : input).search)
    await new Promise(resolve => setTimeout(resolve, server.takes))
    return new Response('{}', {status: server.status})
  }, state => told.push(state))
  const sync = (position: string | number, connection = 'rooms', signal?: AbortSignal) =>
    fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position}`, {method: 'POST', body: JSON.stringify({conn_id: connection}), signal})
  /** As the engine does: at once, until the time is over. */
  const repeat = async (ms: number, position: string | number = 1) => {
    const end = Date.now() + ms
    const loop = async () => { while (Date.now() < end) await sync(position) }
    const done = loop()
    await vi.advanceTimersByTimeAsync(ms + 60_000)
    await done
  }
  /** That many in a row, and not a moment longer. */
  const again = async (times: number, connection?: string) => {
    for (let i = 0; i < times; i++) {
      let answered = false
      void sync(1, connection).then(() => { answered = true })
      while (!answered) await vi.advanceTimersByTimeAsync(50)
    }
  }
  const next = async (position: string | number, connection?: string) => {
    const answer = sync(position, connection)
    await vi.advanceTimersByTimeAsync(server.takes)
    return answer
  }
  return {sent, told, server, fetch, sync, repeat, again, next}
}

it('lets an engine that gets on ask as often as it likes', async () => {
  const {sent, told, next} = setUp()
  for (let position = 0; position < 100; position++) {
    await next(position)
    await next('same', `other ${position}`)
  }
  expect([sent.length, told]).toEqual([200, []])
})

it('doesn’t take waiting for news in vain for trouble', async () => {
  const {sent, told, server, repeat} = setUp()
  server.takes = 30_000
  await repeat(300_000)
  expect([sent.length, told]).toEqual([10, []])
})

it('slows down an engine that asks the same again and again', async () => {
  const {sent, repeat} = setUp()
  await repeat(60_000)
  expect(sent.length).toBeGreaterThan(8)
  expect(sent.length).toBeLessThan(15)
})

it('says that the engine is stuck only if the server did answer', async () => {
  const ok = setUp()
  await ok.repeat(5000)
  expect(ok.told).toEqual(['stuck', 'stuck', 'failing', 'stuck', 'stuck'])
  const refused = setUp()
  refused.server.status = 429
  await refused.repeat(5000)
  expect(refused.told).toEqual(['failing'])
})

it('doesn’t call the engine stuck while something is being sent', async () => {
  const {told, server, fetch, again} = setUp()
  server.takes = 3000
  for (const [method, path] of [['PUT', 'client/v3/rooms/!r/send/m.room.message/1'], ['POST', 'media/v3/upload']]) void fetch(`https://x/_matrix/${path}`, {method, body: '{}'})
  server.takes = 10
  await again(5)
  expect(told).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  await again(1)
  expect(told).toContain('stuck')
})

it('says when it goes on, and only that connection counts', async () => {
  const {told, server, repeat, next} = setUp()
  server.status = 500
  await repeat(5000)
  await next(2, 'keys')
  expect(told).toEqual(['failing'])
  await next(2)
  expect(told).toEqual(['failing', 'fine'])
})

it('is out of trouble once the server keeps a sync open to wait for news', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 500
  await again(7)
  Object.assign(server, {status: 200, takes: 30_000})
  void sync(1)
  await vi.advanceTimersByTimeAsync(4000)
  expect(told).toEqual(['failing'])
  await vi.advanceTimersByTimeAsync(20_000)
  expect(told).toEqual(['failing', 'fine'])
})

it('lets the other connection go on at once when one got through, and is in trouble while either is', async () => {
  const {sent, told, server, sync, again, next} = setUp()
  server.status = 500
  await again(9, 'rooms')
  await again(9, 'keys')
  told.length = 0
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(100)
  const before = sent.length
  server.status = 200
  await next(2, 'other')
  await vi.advanceTimersByTimeAsync(100)
  expect(sent.length).toBe(before + 2)
  await next(2, 'rooms')
  expect(told).toEqual([])
  await next(2, 'keys')
  expect(told).toEqual(['fine'])
})

it('doesn’t hold back a request that the engine gave up', async () => {
  const {sent, sync, next} = setUp()
  for (let i = 0; i < 6; i++) {
    const answer = sync(1)
    await vi.advanceTimersByTimeAsync(4000)
    await answer
  }
  const before = sent.length
  const abort = new AbortController()
  void sync(1, 'rooms', abort.signal)
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before)
  abort.abort()
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before + 1)
  await next(2)
})

it('leaves everything else alone', async () => {
  const {fetch, sent, told} = setUp()
  const all = Promise.all(Array.from({length: 50}, () => fetch('https://x/_matrix/client/v3/keys/query?pos=1', {method: 'POST', body: '{}'})))
  await vi.advanceTimersByTimeAsync(10)
  await all
  expect([sent.length, told]).toEqual([50, []])
})

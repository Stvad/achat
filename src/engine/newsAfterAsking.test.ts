import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {holdNewsWhileAsking, LONGEST_MS} from './newsAfterAsking'

const [SYNC, OTHER] = ['https://x.org/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=1', 'https://x.org/_matrix/client/v3/keys/query']
let news: ReturnType<typeof holdNewsWhileAsking>
let arrived: string[]
const get = async (url: string) => {
  void news.fetch(url).then(() => arrived.push(url))
  await vi.advanceTimersByTimeAsync(0)
}
beforeEach(() => {
  vi.useFakeTimers()
  arrived = []
  news = holdNewsWhileAsking(async () => new Response('{}'))
})
afterEach(() => void vi.useRealTimers())

it('hands on what a sync brings at once while nobody is being asked', async () => {
  await get(SYNC)
  expect(arrived).toEqual([SYNC])
})

it.each(['worked', 'failed'])('holds it until the engine is done with asking, when that %s, and nothing else', async how => {
  const question = Promise.withResolvers<string>()
  const asked = news.ask(question.promise)
  await get(SYNC)
  await get(OTHER)
  expect(arrived).toEqual([OTHER])
  if (how === 'worked') question.resolve('$id')
  else question.reject(new Error('offline'))
  await (how === 'worked' ? expect(asked).resolves.toBe('$id') : expect(asked).rejects.toThrow('offline'))
  await vi.advanceTimersByTimeAsync(0)
  expect(arrived).toEqual([OTHER, SYNC])
  await get(SYNC)
  expect(arrived).toHaveLength(3)
})

it('holds it only so long, and nothing after that, or a question without an end would stop all news', async () => {
  void news.ask(new Promise(() => {}))
  await get(SYNC)
  await vi.advanceTimersByTimeAsync(LONGEST_MS - 1)
  expect(arrived).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(arrived).toEqual([SYNC])
  await get(SYNC)
  expect(arrived).toHaveLength(2)
})

it('waits for each question that’s on its way, whichever ends first', async () => {
  const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  void news.ask(first.promise)
  void news.ask(second.promise)
  await get(SYNC)
  second.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(arrived).toEqual([])
  first.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(arrived).toEqual([SYNC])
})

import {expect, it, vi} from 'vitest'
import {createTurns, LONGEST_MS} from './inTurn'

const settle = () => new Promise(resolve => setTimeout(resolve))

it('begins only so many at once, and none that nobody waits for any more', async () => {
  const inTurn = createTurns(2)
  const wanted = new Set([0, 1, 2, 3, 4])
  const loads = [0, 1, 2, 3, 4].map(n => ({...Promise.withResolvers<string>(), begin: vi.fn(), n}))
  const answers = loads.map(({promise, begin, n}) => inTurn(() => { begin(); return promise }, () => wanted.has(n)))
  const begun = () => loads.filter(({begin}) => begin.mock.calls.length).map(({n}) => n)
  await settle()
  expect(begun()).toEqual([0, 1])
  wanted.delete(2)
  wanted.delete(0) // it has begun, so it still takes up its place
  await settle()
  expect(begun()).toEqual([0, 1])
  loads[0].reject(new Error('gone'))
  await expect(answers[0]).rejects.toThrow('gone')
  await settle()
  expect(begun()).toEqual([0, 1, 3])
  expect(await answers[2]).toBeNull()
  loads[1].resolve('one')
  loads[3].resolve('three')
  expect([await answers[1], await answers[3]]).toEqual(['one', 'three'])
  await settle()
  expect(begun()).toEqual([0, 1, 3, 4])
})

it('doesn’t wait for ever for one that’s stuck, and counts it only once', async () => {
  vi.useFakeTimers()
  const inTurn = createTurns(1)
  const stuck = Promise.withResolvers<string>()
  const answer = inTurn(() => stuck.promise, () => true)
  const others = [vi.fn(() => new Promise(() => {})), vi.fn(() => new Promise(() => {}))]
  for (const load of others) void inTurn(load, () => true)
  await vi.advanceTimersByTimeAsync(LONGEST_MS)
  expect(others.map(({mock}) => mock.calls.length)).toEqual([1, 0])
  stuck.resolve('late')
  expect(await answer).toBe('late')
  await vi.advanceTimersByTimeAsync(0)
  expect(others.map(({mock}) => mock.calls.length)).toEqual([1, 0])
  vi.useRealTimers()
})

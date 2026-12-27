import {expect, it, vi} from 'vitest'
import {createTurns} from './inTurn'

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

import {expect, it} from 'vitest'
import {fewAtOnce} from './fewAtOnce'

it('runs that many at once, the others in order, and goes on after one that failed', async () => {
  const inLine = fewAtOnce(2, 30_000)
  const begun: number[] = []
  const works = Array.from({length: 5}, () => Promise.withResolvers<number>())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const all = works.map(({promise}, i) => inLine(() => {
    begun.push(i)
    return promise
  }))
  const ends = Promise.allSettled(all)
  await settle()
  expect(begun).toEqual([0, 1])
  works[1].reject(new Error('it failed'))
  await settle()
  expect(begun).toEqual([0, 1, 2])
  works.forEach(({resolve}, i) => resolve(i))
  expect((await ends).map(({status}) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled'])
  expect(begun).toEqual([0, 1, 2, 3, 4])
  await inLine(async () => begun.push(5))
  expect(begun.at(-1), 'also later').toBe(5)
})

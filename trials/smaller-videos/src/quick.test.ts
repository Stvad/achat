import {expect, it} from 'vitest'
import {thinner} from './quick'

const kept = (perSecond: number | null, times: number[]) => times.filter(thinner(perSecond))
const every = (perSecond: number, count: number) => Array.from({length: count}, (_, i) => i / perSecond)

it('leaves 30 of 60 or 240 pictures a second, evenly', () => {
  expect(kept(30, every(60, 120))).toEqual(every(30, 60))
  expect(kept(30, every(240, 480))).toHaveLength(60)
})

it('keeps every picture where 30 are meant, although phones aren’t exact', () => {
  expect(kept(30, every(30, 300).map((at, i) => at + (i % 3 - 1) * 0.0003))).toHaveLength(300)
})

it('keeps all of them without a limit', () => {
  expect(kept(null, every(240, 100))).toHaveLength(100)
})

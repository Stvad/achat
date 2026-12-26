import {expect, it} from 'vitest'
import {toBars} from './bars'

it('fits any waveform into the same number of bars, scaled to the loudest', () => {
  expect(toBars([0, 0.1, 0.5, 0.2], 2)).toEqual([0.2, 1])
  expect(toBars([0.5, 0.25], 4)).toEqual([1, 1, 0.5, 0.5])
  expect(toBars([], 3)).toEqual([0, 0, 0])
  expect(toBars([0, 0], 2)).toEqual([0, 0])
})

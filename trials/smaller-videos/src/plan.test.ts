import {expect, it} from 'vitest'
import {LIMIT, planFor, STEPS, type Source} from './plan'

const [small, , large] = STEPS
const phone: Source = {width: 2160, height: 3840, picturesPerSecond: 60, seconds: 10, bitsPerSecond: 50_000_000, soundBitsPerSecond: 190_000}

it('makes the shorter side as long as the step says, whichever way the phone was held', () => {
  expect(planFor(phone, small)).toMatchObject({width: 720, height: 1280})
  expect(planFor({...phone, width: 3840, height: 2160}, large)).toMatchObject({width: 1920, height: 1080})
})

it('never makes anything larger, and sides stay even', () => {
  expect(planFor({...phone, width: 480, height: 853, bitsPerSecond: 900_000}, small)).toEqual({width: 480, height: 854, picturesPerSecond: 30, bitsPerSecond: 900_000})
})

it('leaves out pictures only where there are clearly more than 30 a second', () => {
  expect(planFor({...phone, picturesPerSecond: 240}, small).picturesPerSecond).toBe(30)
  expect(planFor({...phone, picturesPerSecond: 30.02}, small).picturesPerSecond).toBeNull()
  expect(planFor({...phone, picturesPerSecond: 21.2}, small).picturesPerSecond).toBeNull()
})

it('gives a long video fewer bits, so that it stays under the limit', () => {
  const long = {...phone, seconds: 600}
  const {bitsPerSecond} = planFor(long, large)
  expect(bitsPerSecond).toBeLessThan(large.bitsPerSecond)
  expect((bitsPerSecond + long.soundBitsPerSecond) * long.seconds / 8).toBeLessThan(LIMIT)
})

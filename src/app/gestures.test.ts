import {expect, it} from 'vitest'
import {pull} from './gestures'

it('follows the finger, then resists, and never goes left', () => {
  expect(pull(-20)).toBe(0)
  expect(pull(40)).toBe(40)
  expect(pull(100)).toBeGreaterThan(pull(60))
  expect(pull(1000)).toBeLessThan(81)
})

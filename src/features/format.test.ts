import {expect, it} from 'vitest'
import {formatDuration, formatSize} from './format'

it('writes durations like a clock', () => {
  expect([0, 5.4, 65, 3665, -1].map(formatDuration)).toEqual(['0:00', '0:05', '1:05', '1:01:05', '0:00'])
})

it('writes sizes the way people say them', () => {
  expect([12, 3400, 2_340_000].map(formatSize)).toEqual(['12 B', '3 KB', '2.3 MB'])
})

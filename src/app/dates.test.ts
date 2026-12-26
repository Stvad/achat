import {afterEach, expect, it, vi} from 'vitest'
import {formatWhen} from './dates'

afterEach(() => void vi.useRealTimers())

it('names the year only when it isn’t this one', () => {
  vi.useFakeTimers({now: new Date(2026, 0, 2, 12)})
  expect(formatWhen(new Date(2025, 11, 30).getTime())).toContain('2025')
  expect(formatWhen(new Date(2026, 0, 1).getTime())).not.toContain('2026')
})

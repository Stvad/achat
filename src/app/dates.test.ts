import {afterEach, expect, it, vi} from 'vitest'
import {formatDay, formatWhen, nearDay} from './dates'

afterEach(() => void vi.unstubAllEnvs())

const at = (year: number, month: number, day: number, hour = 0) => new Date(year, month, day, hour).getTime()
const now = at(2026, 0, 2, 12) // a Friday

it('calls the days around today by their names', () => {
  expect([at(2026, 0, 2, 0), at(2026, 0, 1, 23), at(2026, 0, 3, 0), at(2025, 11, 31, 23), at(2026, 0, 4, 0)].map(day => nearDay(day, now)))
    .toEqual(['Today', 'Yesterday', 'Tomorrow', null, null])
})

it('goes by the calendar, not by hours, also when the clocks change', () => {
  vi.stubEnv('TZ', 'Europe/Berlin')
  expect(at(2026, 2, 30) - at(2026, 2, 29), 'a day of 23 hours').toBe(23 * 3_600_000)
  for (const month of [2, 9]) for (let day = 20; day < 31; day++) {
    expect(nearDay(at(2026, month, day, 0), at(2026, month, day + 1, 23))).toBe('Yesterday')
    expect(nearDay(at(2026, month, day, 23), at(2026, month, day + 2, 0))).toBe(null)
  }
})

it('says in a list when something was, as shortly as it can', () => {
  expect(formatWhen(at(2026, 0, 2, 9), now)).toMatch(/9:00/)
  expect(formatWhen(at(2026, 0, 1, 9), now)).toBe('Yesterday')
  expect(formatWhen(at(2025, 11, 31, 9), now)).toBe('Wed')
  expect(formatWhen(at(2025, 11, 27, 9), now)).toBe('Sat')
  expect(formatWhen(at(2025, 11, 26, 9), now)).toBe('Dec 26, 2025') // a Friday too, so its name would be today’s
  expect(formatWhen(at(2026, 0, 2, 9), at(2026, 5, 1))).toBe('Jan 2')
  expect(formatWhen(0, now)).toBe('')
})

it('doesn’t call a day that’s still to come by a name that means the last one', () => {
  expect(formatWhen(at(2026, 0, 5, 9), now)).toBe('Jan 5')
})

it('heads a day in a conversation with its name, or its date, with the year only if it isn’t this one', () => {
  expect(formatDay(at(2026, 0, 2, 9), now)).toBe('Today')
  expect(formatDay(at(2026, 0, 1, 9), now)).toBe('Yesterday')
  expect(formatDay(at(2026, 0, 2, 9), at(2026, 5, 1))).toBe('Fri, Jan 2')
  expect(formatDay(at(2025, 11, 30, 9), now)).toBe('Tue, Dec 30, 2025')
})

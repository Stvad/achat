import {expect, it} from 'vitest'
import {formatDue, timeChoices, toField} from './times'

const offered = (now: Date) => timeChoices(now).map(({label, at}) => [label, toField(at)])

it('offers times that make sense at that hour', () => {
  expect(offered(new Date(2026, 11, 23, 10, 20))).toEqual([ // a Wednesday
    ['In an hour', '2026-12-23T11:20'], ['In 3 hours', '2026-12-23T13:20'], ['This evening', '2026-12-23T18:00'],
    ['Tomorrow morning', '2026-12-24T09:00'], ['Next Monday', '2026-12-28T09:00'],
  ])
  expect(offered(new Date(2026, 11, 23, 15, 0)).map(([label]) => label), 'the evening is about as far as three hours').not.toContain('This evening')
  expect(offered(new Date(2026, 11, 24, 2, 0)), 'still up').toContainEqual(['This morning', '2026-12-24T09:00'])
})

it('doesn’t offer the same morning twice, and on a Monday means the one after', () => {
  expect(offered(new Date(2026, 11, 27, 12)).map(([label]) => label)).not.toContain('Next Monday')
  expect(offered(new Date(2026, 11, 28, 12))).toContainEqual(['Next Monday', '2027-01-04T09:00'])
})

it('only offers what is still to come', () => {
  for (let hour = 0; hour < 24 * 7; hour++) {
    const now = new Date(2026, 2, 5, hour, 59) // clocks change in this week, in some places
    const times = timeChoices(now).map(({at}) => at)
    expect(Math.min(...times)).toBeGreaterThan(now.getTime())
    expect(new Set(times.map(at => toField(at))).size).toBe(times.length)
  }
})

it('says the day in words when it’s near', () => {
  const now = new Date(2026, 11, 31, 22, 0).getTime()
  const day = (...at: [number, number, number, number]) => formatDue(new Date(...at).getTime(), now).replace(/, [^,]*$/, '')
  expect(day(2026, 11, 31, 23)).toBe('Today')
  expect(day(2027, 0, 1, 0)).toBe('Tomorrow')
  expect(day(2026, 11, 30, 23)).toBe('Yesterday')
  expect(day(2027, 0, 5, 9)).toContain('2027')
  expect(day(2026, 11, 20, 9)).not.toContain('2026')
})

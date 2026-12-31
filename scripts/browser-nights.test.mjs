// @vitest-environment node
import {describe, expect, it} from 'vitest'
import {countNight, readNights, sayFailed, show} from './browser-nights.mjs'

const RUN = 'https://github.com/x/y/actions/runs/1'
const run = (time, failed = null, seed = null) => ({browserName: 'webkit', scenario: 'pins', time, seed, failed})
const night = (reports, before, expected = reports.length) => countNight({day: '2027-01-01', run: RUN, reports, expected, before})

describe('whole runs in a row without a failure', () => {
  const clean = [[run(0), run(1), run(2)], [run(0), run(1), run(2)]]
  it('go on from the night before', () => {
    expect(night(clean, {inARow: 40})).toMatchObject({inARow: 43, usual: 6, usualFailed: 0})
    expect(night(clean)).toMatchObject({inARow: 3})
  })
  it('begin anew after the last one with a failure', () => {
    expect(night([[run(0), run(1, 'no'), run(2)], [run(0), run(1), run(2)]], {inARow: 40}).inARow).toBe(1)
    expect(night([[run(0, 'no'), run(1), run(2, 'no')]], {inARow: 40}).inARow).toBe(0)
  })
  it('don’t count what fails with answers held back, and nothing when a part is missing', () => {
    expect(night([...clean, [run(0, 'no', 7), run(1, null, 8)]], {inARow: 40})).toMatchObject({inARow: 43, late: 2, lateFailed: 1})
    expect(night(clean, {inARow: 40}, 3)).toMatchObject({inARow: 0, isComplete: false})
  })
})

it('names each that failed, how, and the number that repeats it', () => {
  const reports = [[run(0, 'Timed out waiting for the news\nmore'), run(1, 'Timed out waiting for the news', 12), run(2, 'Other', 13), run(3)]]
  const text = sayFailed(reports, night(reports))
  expect(text).toContain('- `pins` in WebKit, 3×: `Timed out waiting for the news` (nothing held back, LATE=12); `Other` (LATE=13)')
  expect(sayFailed([[run(0)]], night([[run(0)]]))).toBeNull()
  expect(sayFailed([[run(0)]], night([[run(0)]], undefined, 2))).toContain('ended before it could say')
})

it('reads back what it wrote, and nobody else’s', () => {
  const nights = [night([[run(0)]]), night([[run(0, 'no')]])]
  expect(readNights(show(nights))).toEqual(nights)
  expect(show(nights)).toContain('**0 so far.**')
  expect(readNights('A comment')).toBeNull()
  expect(() => readNights('<!-- browser-nights: [{}] -->\n')).toThrow('can’t be read')
})

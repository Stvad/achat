// @vitest-environment node
import {expect, it} from 'vitest'
import {countWeek, findWorse, lastWeek, readWeeks, show, timeOf} from './numbers.mjs'

const at = minutes => new Date(Date.UTC(2026, 11, 21) + minutes * 60_000).toISOString()
const job = (name, from, to, conclusion = 'SUCCESS') => ({name, conclusion, startedAt: at(from), completedAt: at(to)})
/** Waits 2 minutes for its first machines, and 1 for the last. */
const check = (from, more) => ({workflow: 'Check', event: 'pull_request', conclusion: 'SUCCESS', createdAt: at(from),
  jobs: [job('rest', from + 2, from + 4), job('webkit 1/3', from + 2, from + 5), job('check', from + 6, from + 7)], ...more})

it('tells waiting for a machine from work, also if parts run side by side', () => {
  expect(timeOf(check(0))).toEqual({total: 7, waiting: 3})
  const deploy = {createdAt: at(0), jobs: [job('same', 1, 2), job('build', 0, 9), job('check / webkit 1/3', 4, 7), job('check / check', 7, 8), job('upload', 10, 11)]}
  expect(timeOf(deploy)).toEqual({total: 11, waiting: 1}) // the build took longest here
  expect(timeOf({createdAt: at(0), jobs: [job('same', 0, 1), job('build', 0, 1), job('check', 1, 1, 'SKIPPED'), job('upload', 1, 2)]})).toEqual({total: 2, waiting: 0})
})

it('takes the week from Monday to Monday that has ended', () => {
  for (const day of ['2026-12-28T00:00:00Z', '2026-12-28T03:41:00Z', '2027-01-03T23:59:59Z']) expect(lastWeek(new Date(day))).toBe('2026-12-21')
  expect(lastWeek(new Date('2027-01-04T03:41:00Z'))).toBe('2026-12-28')
})

it('counts a week', () => {
  const week = countWeek('2026-12-21', {
    pulls: [
      {runs: [check(0, {conclusion: 'SKIPPED', jobs: []}), check(10)], mergedAt: at(20), deploy: {createdAt: at(21), jobs: [job('upload', 22, 24)]}},
      {runs: [check(0, {createdAt: at(-4)})], mergedAt: at(20), deploy: {createdAt: at(21), jobs: [job('upload', 22, 24)]}},
      {runs: [check(0, {workflow: 'Draft'}), check(0, {event: 'workflow_dispatch'}), check(0, {conclusion: 'FAILURE'})], mergedAt: at(0), deploy: undefined}, // merged without a check of its own, and not live yet
    ],
    checks: [{conclusion: 'success'}, {conclusion: 'failure'}, {conclusion: 'cancelled'}, {conclusion: 'skipped'}, {conclusion: 'success', passedLater: true}],
    nights: [{conclusion: 'success', minutes: 8}, {conclusion: 'failure', minutes: 12}, {conclusion: 'cancelled', minutes: 1}],
  })
  expect(week).toEqual({week: '2026-12-21', checked: {median: 9, waiting: 5, count: 2}, live: {median: 4, waiting: 1, count: 2},
    repeated: {passedLater: 1, count: 3}, nights: {median: 10, found: 1, count: 2}})
})

it('counts a week in which nothing happened', () => {
  const none = countWeek('2026-12-21', {pulls: [], checks: [], nights: []})
  expect(none.checked).toEqual({median: null, waiting: null, count: 0})
  expect(show([none])).toContain('| 21 Dec | – | – | – | – |')
  expect(findWorse([none, none, none])).toEqual([])
})

const week = (n, {checked = 5, live = 5, count = 50, passedLater = 2, night = 8} = {}) => ({week: `2027-01-${String(4 + n * 7).padStart(2, '0')}`, checked: {median: checked, waiting: 1, count},
  live: {median: live, waiting: 1, count}, repeated: {passedLater, count: 100}, nights: {median: night, found: 0, count: 7}})

it('says what got clearly worse than in the weeks before', () => {
  const before = [week(0), week(1), week(2, {checked: 30})] // one bad week doesn't move the median
  expect(findWorse([...before, week(3)])).toEqual([])
  expect(findWorse([...before, week(3, {checked: 7.4, live: 7.4})])).toEqual([])
  expect(findWorse([...before, week(3, {checked: 8, night: 14})]).map(({what}) => what)).toEqual(['ready until checked', 'the nightly random tests'])
  expect(findWorse([...before, week(3, {live: 8})])).toEqual([{what: 'merged until live', now: '8 min', before: '5 min'}])
  expect(findWorse([...before, week(3, {passedLater: 8})])).toEqual([{what: 'checks that failed, and passed when repeated', now: '8 of 100', before: '2%'}])
})

it('raises no alarm over little', () => {
  expect(findWorse([week(0, {checked: 1}), week(1, {checked: 1}), week(2, {checked: 2.5})])).toEqual([]) // over twice as long, but nobody notices
  expect(findWorse([week(0), week(1), week(2, {checked: 90, live: 90, count: 4})])).toEqual([])
  expect(findWorse([week(0, {passedLater: 0}), week(1, {passedLater: 0}), week(2, {passedLater: 3})])).toEqual([])
  expect(findWorse([week(0), week(1, {checked: 90})])).toEqual([]) // one week isn't enough to compare with
  expect(findWorse([week(0, {count: 3}), week(1), week(2, {checked: 90})])).toEqual([])
})

it('compares with the four weeks before, not with older ones', () => {
  expect(findWorse([0, 1, 2, 3, 4].map(n => week(n, {checked: 5})).concat(week(5, {checked: 20})))).toHaveLength(1)
  expect(findWorse([5, 5, 5, 5, 5, 20, 20, 20, 20, 20].map((checked, n) => week(n, {checked})))).toEqual([])
})

it('keeps the weeks in the comment, and one that is counted again only once', () => {
  const weeks = [week(0), week(1)]
  expect(readWeeks(show(weeks))).toEqual(weeks)
  expect(readWeeks('Somebody’s comment')).toBeNull()
  expect(() => readWeeks(show(weeks).replace('"week":', '"weak":'))).toThrow()
  const text = show(weeks)
  expect(text).toContain('| 11 Jan | 5 min (1 waiting) | 5 min (1 waiting) | 2 of 100 | 8 min, found something in 0 of 7 |')
})

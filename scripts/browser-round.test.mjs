// @vitest-environment node
import {expect, it} from 'vitest'
import {show, sumUp} from './browser-round.mjs'

const run = (scenario, failed = null, seed = null, browserName = 'webkit') => ({scenario, browserName, seed, failed})

it('tells what broke from what isn’t steady', () => {
  const round = sumUp([
    {went: [run('pins', 'Timed out waiting for the news\nmore'), run('core')], again: [1, 2, 3].map(() => run('pins', 'no'))},
    {went: [run('pins', 'no', 7), run('place', 'no', null, 'chromium')], again: [run('pins', 'no', 7), run('pins', null, 7), run('pins', null, 7)]},
  ], 2)
  expect(round).toMatchObject({runs: 4, isGood: false, missing: 0})
  expect(round.failed.map(({scenario, seed, tries, failedAgain}) => [scenario, seed, failedAgain, tries])).toEqual([['pins', null, 3, 3], ['pins', 7, 1, 3], ['place', null, 0, 0]])
  const text = show(round)
  for (const part of ['3 of 4 runs failed', 'Failed each time again', 'Failed 1 of 3 times again', 'It wasn’t tried again', 'LATE=7 node scripts/browser-test.mjs webkit --only pins', '> Timed out waiting for the news\n']) expect(text).toContain(part)
})

it('is good only if every part said that all passed', () => {
  const good = {went: [run('pins')], again: null}
  expect(sumUp([good, good], 2).isGood).toBe(true)
  expect(show(sumUp([good, good], 2))).toBe('All 2 runs passed.')
  expect(sumUp([good], 2)).toMatchObject({isGood: false, missing: 1})
  expect(show(sumUp([good], 2))).toContain('1 parts ended before')
})

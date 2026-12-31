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
  expect(text.match(/last good round broke it/g)).toHaveLength(1) // not said of what failed only now and then
  for (const part of ['3 of 4 runs failed', 'Failed each time again', 'Failed 1 of 3 times again', 'It wasn’t tried again', 'LATE=7 node scripts/browser-test.mjs webkit --only pins', '> Timed out waiting for the news\n']) expect(text).toContain(part)
})

it('is good only if every part said that all passed', () => {
  const good = {went: [run('pins')], again: null}
  expect(sumUp([good, good], 2).isGood).toBe(true)
  expect(show(sumUp([good, good], 2))).toBe('All 2 runs passed.')
  expect(sumUp([good], 2)).toMatchObject({isGood: false, missing: 1})
  expect(show(sumUp([good], 2))).toContain('1 parts ended before')
  expect(sumUp([good], 1, 'failure').isGood).toBe(false)
  expect(show(sumUp([good], 1, 'failure'))).toContain('went wrong apart from its tests')
})

it('names what was left out, and doesn’t count it as passed', () => {
  const round = sumUp([{went: [run('pins', null, 7), {...run('search', null, 7), leftOut: 'https://x.example/1'}], again: null}], 1)
  expect(round.isGood).toBe(true)
  expect(show(round)).toMatch(/^All 1 runs passed\.[^]*- `search` in WebKit with `LATE=7`: https:\/\/x\.example\/1$/)
})

it('doesn’t blame the newest changes for what may only show in this way of holding answers back', () => {
  const text = show(sumUp([{went: [run('pins', 'no', 7)], again: [1, 2, 3].map(() => run('pins', 'no', 7))}], 1))
  expect(text).toContain('or it’s older')
})

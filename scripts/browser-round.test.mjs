// @vitest-environment node
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {findsOf, readReport, show, sumUp} from './browser-round.mjs'

const run = (scenario, failed = null, seed = null, browserName = 'webkit') => ({scenario, browserName, seed, failed})

it('tells what broke from what isn’t steady', () => {
  const round = sumUp([
    {went: [run('pins', 'Timed out waiting for the news\nmore'), run('core')], again: [1, 2, 3].map(() => run('pins', 'no'))},
    {went: [run('pins', 'no', 7), run('place', 'no', null, 'chromium')], again: [run('pins', 'no', 7), run('pins', null, 7), run('pins', null, 7)]},
  ], 2)
  expect(round).toMatchObject({runs: 4, isGood: false, missing: 0})
  expect(round.failed.map(({scenario, seed, tries, failedAgain}) => [scenario, seed, failedAgain, tries])).toEqual([['pins', null, 3, 3], ['pins', 7, 1, 3], ['place', null, 0, 0]])
  const text = show(round)
  expect(text.match(/round before broke it/g)).toHaveLength(1) // not said of what failed only now and then
  for (const part of ['3 of 4 runs failed', 'Failed each time again', 'Failed 1 of 3 times again', 'It wasn’t tried again', 'LATE=7 node scripts/browser-test.mjs webkit --only pins', '> `Timed out waiting for the news`\n']) expect(text).toContain(part)
})

it('is good only if every part said that all passed', () => {
  const good = {went: [run('pins')], again: null}
  expect(sumUp([good, good], 2).isGood).toBe(true)
  expect(show(sumUp([good, good], 2))).toBe('All 2 runs passed.')
  expect(sumUp([good], 2)).toMatchObject({isGood: false, missing: 1})
  expect(show(sumUp([good], 2))).toContain('ended before they could say how it went: 1.')
  expect(sumUp([good], 1, 'failure').isGood).toBe(false)
  expect(show(sumUp([good], 1, 'failure'))).toContain('went wrong apart from its tests')
})

it('has something to say in an issue for each scenario, and for a round that went wrong apart from them', () => {
  const failing = {went: [run('pins', '@bob:x isn’t there'), run('pins', 'no', 7), run('core')], again: null}
  expect(findsOf(sumUp([failing], 1)).map(({name}) => name)).toEqual(['pins', 'pins'])
  expect(findsOf(sumUp([failing], 1))[0].text).toContain('`@bob:x isn’t there`') // or GitHub tells whoever is called bob
  expect(findsOf(sumUp([failing], 2)).map(({name}) => name)).toEqual(['pins', 'pins', 'Browser round'])
  expect(findsOf(sumUp([{went: [run('core')]}], 1, 'failure'))).toEqual([{name: 'Browser round', text: expect.stringContaining('apart from its tests')}])
  expect(findsOf(sumUp([{went: [run('core')]}], 1))).toEqual([])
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

it('takes a report that was cut off for a part that couldn’t say how it went', () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-round-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  writeFileSync(join(folder, 'part-0.json'), '[{"scenario": "pi')
  expect([readReport(join(folder, 'part-0.json')), readReport(join(folder, 'part-1.json'))]).toEqual([null, null])
  expect(sumUp([{went: null}, {went: [run('core')]}], 2).missing).toBe(1)
})

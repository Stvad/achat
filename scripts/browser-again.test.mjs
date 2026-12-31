// @vitest-environment node
import {expect, it} from 'vitest'
import {runsAgain} from './browser/again.mjs'

const ALL = Array.from({length: 120}, (_, i) => `scenario-${i}`)
const files = count => ALL.slice(0, count).map(name => `scripts/browser/${name}.scenario.mjs`)
const BOTH = ['chromium', 'webkit']

it('runs what changed twenty times in each browser, half of them with other delays each time', () => {
  const runs = runsAgain([...files(1), 'scripts/browser/fixture.mjs', 'src/app/App.tsx', 'scripts/browser/gone.scenario.mjs'], ALL, BOTH)
  for (const browser of BOTH) {
    const seeds = runs.filter(({browserName}) => browserName === browser).map(({seed}) => seed)
    expect(seeds.filter(seed => seed === null)).toHaveLength(10)
    expect(seeds.filter(seed => seed !== null)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  }
  expect(new Set(runs.map(({scenario}) => scenario))).toEqual(new Set(['scenario-0']))
})

it('runs nothing again when no scenario changed', () => {
  expect(runsAgain(['scripts/browser/fixture.mjs'], ALL, BOTH)).toEqual([])
})

it('runs many less often, but each in both ways', () => {
  for (const count of [3, 4, 15, 40, 120]) {
    const runs = runsAgain(files(count), ALL, ['webkit'])
    for (const name of ALL.slice(0, count)) expect(new Set(runs.filter(({scenario}) => scenario === name).map(({seed}) => seed === null)).size).toBe(2)
    expect(runs.length).toBeLessThanOrEqual(Math.max(60, 2 * count))
  }
})

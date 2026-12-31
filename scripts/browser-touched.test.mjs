// @vitest-environment node
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {whyRare} from './browser/selection.mjs'
import {filesOf, linksOf} from './browser-touched.mjs'

const RARE = ['place', 'media']
const USUAL = ['a', 'b', 'c', 'd']
/** Function `0-100` is from one.ts, `200-300` from two.ts. */
const originOf = (file, at) => (file !== 'app.js' ? null : at < 100 ? 'src/one.ts' : 'src/two.ts')
const all = (names, functions) => Object.fromEntries(names.map(name => [name, {'app.js': functions}]))
const read = links => Object.fromEntries(Object.entries(links).map(([file, scenarios]) => [file, [...scenarios].sort()]))

it('links a scenario to a file where it runs what at most three of the usual ones run', () => {
  expect(read(linksOf({...all(USUAL, {'0-100': []}), ...all(['place'], {'0-100': [], '200-300': []})}, RARE, originOf).links)).toEqual({'src/two.ts': ['place']})
  expect(read(linksOf({...all(USUAL.slice(1), {'0-100': []}), ...all(['place'], {'0-100': []})}, RARE, originOf).links)).toEqual({'src/one.ts': ['place']})
})

it('goes by single branches, not only by whole functions', () => {
  const recorded = {...all(USUAL, {'0-100': [[40, 60]]}), ...all(['place'], {'0-100': []}), ...all(['media'], {'0-100': [[40, 60]]})}
  expect(read(linksOf(recorded, RARE, originOf).links)).toEqual({'src/one.ts': ['place']})
})

it('says nothing of a stand-in for another version', () => {
  expect(linksOf({place: {'other.js': {'0-100': []}}}, RARE, originOf)).toEqual({links: {}, ran: {}, seen: new Set()})
})

it('knows only files of which it’s sure', () => {
  const files = filesOf({
    ours: ['src/one.ts', 'src/types.ts', 'src/worker.ts', 'src/one.css', 'src/styles.css', 'src/lost.css'],
    links: {'src/one.ts': new Set(['place'])}, ran: {'src/One.tsx': new Set(['place', 'media'])}, seen: new Set(['src/One.tsx']), elsewhere: new Set(['src/worker.ts']),
    stylesheets: new Map([['src/one.css', ['src/One.tsx']], ['src/styles.css', ['src/main.tsx']]]),
  })
  expect(files).toEqual({'src/one.ts': ['place'], 'src/types.ts': [], 'src/one.css': ['media', 'place']})
})

const scenarios = readdirSync('scripts/browser').filter(file => file.endsWith('.scenario.mjs')).map(file => [file.replace('.scenario.mjs', ''), readFileSync(`scripts/browser/${file}`, 'utf8')])
const rare = scenarios.flatMap(([name, text]) => (whyRare(text) ? [[name, whyRare(text)]] : []))

it('finds every scenario that says so', () => {
  expect(rare.map(([name]) => name)).toEqual(scenarios.filter(([, text]) => text.includes('everyFewHours')).map(([name]) => name))
})

it.each(rare)('%s names only tests that there are for why it may wait for the hourly round', (_, reason) => {
  for (const [, name] of reason.matchAll(/([\w-]+(?:\.fuzz)?\.test\.\w+)/g)) expect(['src/app', 'src/app/shortcuts', 'src/chat', 'scripts'].some(folder => existsSync(`${folder}/${name}`)), name).toBe(true)
})

it('has recorded what’s left to the round', () => {
  expect(rare.length).toBeGreaterThan(0)
  const touched = JSON.parse(readFileSync('scripts/browser/touched.json', 'utf8'))
  // One that's missing runs always, and one too many is only out of date.
  expect(touched.scenarios.filter(name => scenarios.some(([scenario]) => scenario === name)).length).toBeGreaterThan(0)
})

// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {basename} from 'node:path'
import {expect, it} from 'vitest'
import {whyRare} from './browser/selection.mjs'
import {areOneBuild, filesOf, linksOf} from './browser-touched.mjs'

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

it('looks up each piece, because the outermost function of a file in the build is of many files of ours', () => {
  expect(read(linksOf({...all(USUAL, {'0-300': [[150, 250]]}), ...all(['place'], {'0-300': []})}, RARE, originOf).links)).toEqual({'src/two.ts': ['place']})
})

it('says nothing of a stand-in for another version', () => {
  expect(linksOf({place: {'other.js': {'0-100': []}}}, RARE, originOf)).toEqual({links: {}, seen: new Set()})
})

it('knows only files of which it’s sure', () => {
  const files = filesOf({
    ours: ['src/one.ts', 'src/types.ts', 'src/worker.ts', 'src/constants.ts', 'public/sw/tap.js', 'public/sw/unknown.js'],
    links: {'src/one.ts': new Set(['place', 'media'])}, seen: new Set(['src/one.ts', 'public/sw/tap.js']), built: new Set(['src/one.ts', 'src/worker.ts', 'src/constants.ts']), elsewhere: new Set(['src/worker.ts']),
  })
  expect(files).toEqual({'src/one.ts': ['media', 'place'], 'src/types.ts': [], 'public/sw/tap.js': []})
})

it('has a folder’s index be about what the whole folder is about', () => {
  const ours = ['src/a/index.ts', 'src/a/One.tsx', 'src/b/index.ts', 'src/c.ts']
  expect(filesOf({ours, links: {'src/a/One.tsx': new Set(['place']), 'src/c.ts': new Set(['media'])}, seen: new Set(ours), built: new Set(ours), elsewhere: new Set()}))
    .toEqual({'src/a/index.ts': ['place'], 'src/a/One.tsx': ['place'], 'src/b/index.ts': [], 'src/c.ts': ['media']})
})

it('takes the machines’ records together only if they had the same build', () => {
  expect([areOneBuild([['a-1.js', 'b-1.js'], ['b-1.js', 'a-1.js']]), areOneBuild([['a-1.js'], ['a-2.js']])]).toEqual([true, false])
})

const scenarios = readdirSync('scripts/browser').filter(file => file.endsWith('.scenario.mjs')).map(file => [file.replace('.scenario.mjs', ''), readFileSync(`scripts/browser/${file}`, 'utf8')])
const rare = scenarios.flatMap(([name, text]) => (whyRare(text) ? [[name, whyRare(text)]] : []))

it('finds every scenario that says so', () => {
  expect(rare.map(([name]) => name)).toEqual(scenarios.filter(([, text]) => text.includes('everyFewHours')).map(([name]) => name))
})

const tests = new Set(['src', 'scripts', 'engine-tests'].flatMap(folder => readdirSync(folder, {recursive: true})).map(path => basename(path)))
it.each(rare)('%s names only tests that there are for why it may wait for the next round', (_, reason) => {
  for (const [name] of reason.matchAll(/[\w-]+(?:\.fuzz)?\.test\.\w+/g)) expect(tests.has(name), name).toBe(true)
})

// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {whyRare} from './browser/selection.mjs'
import {areOneBuild, filesOf, linksOf} from './browser-touched.mjs'

const RARE = ['place', 'media']
const USUAL = ['a', 'b', 'c', 'd']
/** Function `0-100` is from one.ts, `200-300` from two.ts. */
const originOf = (file, at) => (file !== 'app.js' ? null : at < 100 ? 'src/one.ts' : 'src/two.ts')
const all = (names, functions, more = {}) => Object.fromEntries(names.map(name => [name, {'app.js': Object.fromEntries(Object.entries(functions).map(([span, idle]) => [span, {idle, ...more}]))}]))
const read = links => Object.fromEntries(Object.entries(links).map(([file, scenarios]) => [file, [...scenarios].sort()]))

it('links a scenario to a file where it runs what at most three of the usual ones run', () => {
  expect(read(linksOf({...all(USUAL, {'0-100': []}), ...all(['place'], {'0-100': [], '200-300': []})}, RARE, originOf))).toEqual({'src/two.ts': ['place']})
  expect(read(linksOf({...all(USUAL.slice(1), {'0-100': []}), ...all(['place'], {'0-100': []})}, RARE, originOf))).toEqual({'src/one.ts': ['place']})
})

it('goes by single branches, not only by whole functions', () => {
  const recorded = {...all(USUAL, {'0-100': [[40, 60]]}), ...all(['place'], {'0-100': []}), ...all(['media'], {'0-100': [[40, 60]]})}
  expect(read(linksOf(recorded, RARE, originOf))).toEqual({'src/one.ts': ['place']})
})

it('takes nothing for noticed by the usual ones, and everything for possible in the others, where the browser didn’t say which branches ran', () => {
  const branch = {'0-100': [[40, 60]]}
  expect(read(linksOf({...all(USUAL, {'0-100': null}, {unsure: true}), ...all(['place'], {'0-100': []})}, RARE, originOf))).toEqual({'src/one.ts': ['place']})
  expect(read(linksOf({...all(USUAL, branch, {unsure: true}), ...all(['place'], branch), ...all(['media'], branch, {unsure: true})}, RARE, originOf))).toEqual({'src/one.ts': ['media']})
  expect(read(linksOf({...all(USUAL, {'0-100': []}, {unsure: true}), ...all(['media'], {'0-100': null}, {unsure: true})}, RARE, originOf))).toEqual({})
})

it('looks up each piece, because the outermost function of a file in the build is of many files of ours', () => {
  expect(read(linksOf({...all(USUAL, {'0-300': [[150, 250]]}), ...all(['place'], {'0-300': []})}, RARE, originOf))).toEqual({'src/two.ts': ['place']})
})

it('says nothing of a stand-in for another version', () => {
  expect(linksOf({place: {'other.js': {'0-100': {idle: []}}}}, RARE, originOf)).toEqual({})
})

it('has a folder’s index be about what the whole folder is about', () => {
  const ours = ['src/a/index.ts', 'src/a/One.tsx', 'src/b/index.ts', 'src/c.ts']
  expect(filesOf(ours, {'src/a/One.tsx': new Set(['place']), 'src/c.ts': new Set(['media'])}))
    .toEqual({'src/a/index.ts': ['place'], 'src/a/One.tsx': ['place'], 'src/c.ts': ['media']})
})

it('takes the machines’ records together only if they had the same build', () => {
  expect([areOneBuild([['a-1.js', 'b-1.js'], ['b-1.js', 'a-1.js']]), areOneBuild([['a-1.js'], ['a-2.js']])]).toEqual([true, false])
})

const scenarios = readdirSync('scripts/browser').filter(file => file.endsWith('.scenario.mjs')).map(file => [file.replace('.scenario.mjs', ''), readFileSync(`scripts/browser/${file}`, 'utf8')])
const rare = scenarios.flatMap(([name, text]) => (whyRare(text) ? [[name, whyRare(text)]] : []))

it('finds every scenario that says so', () => {
  expect(rare.map(([name]) => name)).toEqual(scenarios.filter(([, text]) => text.includes('everyFewHours')).map(([name]) => name))
})

const tests = ['src', 'scripts', 'engine-tests'].flatMap(folder => readdirSync(folder, {recursive: true}).map(path => `/${folder}/${path}`))
it.each(rare)('%s names only tests that there are for why it may wait for the next round', (_, reason) => {
  for (const [name] of reason.matchAll(/[\w/-]+(?:\.fuzz)?\.test\.\w+/g)) expect(tests.some(path => path.endsWith(`/${name}`)), name).toBe(true)
})

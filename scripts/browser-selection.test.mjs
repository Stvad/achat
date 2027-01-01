// @vitest-environment node
import {expect, it} from 'vitest'
import {partOf} from './browser/parts.mjs'
import {readChanges, usedBy, whyRare, whyRun} from './browser/selection.mjs'

const NOW = Date.parse('2027-01-10')
const touched = {at: '2027-01-01', scenarios: ['place', 'media'], files: {'src/app/keepPlace.ts': ['place'], 'src/features/media/Picture.tsx': ['media'], 'src/chat/api.ts': [], 'public/sw/tap.js': ['media'], 'src/styles.css': ['media', 'place']}}
const uses = scenario => new Set([`scripts/browser/${scenario}.scenario.mjs`, ...(scenario === 'media' ? ['src/chat/photos.testing.ts'] : [])])
const whichRun = (changed, more = {}) => [...whyRun({
  rare: ['media', 'place'], changed: changed.map(path => (path.startsWith('+') ? {path: path.slice(1), isNew: true} : {path, isNew: false})),
  everywhere: new Set(['scripts/browser/fixture.mjs', 'scripts/browser/times.json', 'vite.config.ts', 'shared/used.ts']), uses, touched, now: NOW, ...more,
}).keys()].sort()
const ALL = ['media', 'place']

it('runs what a change touches: the scenario itself, what it’s made of, and the code it’s about', () => {
  expect(whichRun([])).toEqual([])
  expect(whichRun(['scripts/browser/place.scenario.mjs'])).toEqual(['place'])
  expect(whichRun(['src/chat/photos.testing.ts'])).toEqual(['media'])
  expect(whichRun(['src/app/keepPlace.ts'])).toEqual(['place'])
  expect(whichRun(['src/chat/api.ts'])).toEqual([])
  expect(whichRun(['public/sw/tap.js'])).toEqual(['media'])
})

it('runs none for what isn’t part of the app that these tests open', () => {
  expect(whichRun(['docs/vision.md', 'AGENTS.md', 'worker/push.ts', 'scripts/merge.mjs', 'scripts/browser/core.scenario.mjs', 'engine-tests/pins.test.ts', 'src/app/keepPlace.test.tsx', 'src/app/x.fuzz.test.ts', 'eslint.config.js', '.github/workflows/fuzz-nightly.yml'])).toEqual([])
})

it('runs none for the times by which they’re spread over the machines, but what else changed with them', () => {
  expect(whichRun(['scripts/browser/times.json'])).toEqual([])
  expect(whichRun(['scripts/browser/times.json', 'src/app/keepPlace.ts'])).toEqual(['place'])
  expect(whichRun(['scripts/browser/times.json', 'scripts/browser/fixture.mjs'])).toEqual(ALL)
})

it('runs all of them in any doubt', () => {
  for (const path of ['scripts/browser/fixture.mjs', 'vite.config.ts', 'shared/used.ts', 'src/engine/worker.ts', 'public/sw.js', 'index.html', 'package.json', 'engine/lock.json', '.github/workflows/check.yml', 'something/new.ts'])
    expect(whichRun([path]), path).toEqual(ALL)
  expect(whichRun([], {now: NOW + 13 * 24 * 3_600_000})).toEqual(ALL)
  expect(whichRun([], {touched: {...touched, scenarios: ['place']}}), 'nobody recorded it').toEqual(['media'])
})

it('goes by what uses a new file, because something that changed as well has to', () => {
  expect(whichRun(['+src/app/new.ts'])).toEqual([])
  expect(whichRun(['+src/app/new.ts', 'src/app/keepPlace.ts'])).toEqual(['place'])
  expect(whichRun(['+public/new.js'])).toEqual(ALL)
  expect(whichRun(['+src/app/new.css'])).toEqual(ALL)
})

it('reads what Git says of a change, whatever a file is called', () => {
  expect(readChanges('M\0src/a.ts\0A\0src/new file.ts\0D\0src/“gone”.ts\0')).toEqual([{path: 'src/a.ts', isNew: false}, {path: 'src/new file.ts', isNew: true}, {path: 'src/“gone”.ts', isNew: false}])
  expect(readChanges('')).toEqual([])
})

it('leaves only those to the round that say why', () => {
  expect(whyRare("import x from './x.mjs'\n\nexport const everyFewHours = 'widths only'\n")).toBe('widths only')
  for (const text of ['', "// export const everyFewHours = 'widths'", "export const everyFewHours = ''", 'export const everyFewHours = true']) expect(whyRare(text), text).toBeUndefined()
})

it('finds what a file is made of by the files it names', () => {
  const files = {
    'scripts/browser/a.scenario.mjs': "import {b} from './b.mjs'\nimport x from '../../src/x'\nreadFileSync(new URL('clip.webm', import.meta.url))\nstep('./nothing.mjs')\nawait import(\"./c.mjs\")",
    'scripts/browser/b.mjs': "import './a.scenario.mjs'", 'scripts/browser/c.mjs': '', 'src/x.ts': '', 'scripts/browser/clip.webm': "'./other.mjs'", 'scripts/browser/other.mjs': '',
  }
  expect([...usedBy('scripts/browser/a.scenario.mjs', path => files[path] ?? null)].sort()).toEqual(['scripts/browser/a.scenario.mjs', 'scripts/browser/b.mjs', 'scripts/browser/c.mjs', 'scripts/browser/clip.webm', 'src/x.ts'])
})

it.each([['none', {}], ['wrong ones', {chromium: {a: -5, b: 'x', c: null, gone: 1e9}, webkit: {d: 0}}], ['right ones', {chromium: {a: 9, b: 2, c: 3, d: 4}, webkit: {a: 5, b: 50, c: 1, d: 7}}]])('has each scenario on exactly one machine with %s of the times', (_, times) => {
  const jobs = ['a', 'b', 'c', 'd'].flatMap(scenario => ['chromium', 'webkit'].map(browserName => ({browserName, scenario})))
  const all = ['1/3', '2/3', '3/3'].flatMap(part => partOf(jobs, part, times))
  const names = list => list.map(({browserName, scenario}) => `${browserName} ${scenario}`).sort()
  expect(names(all)).toEqual(names(jobs))
})

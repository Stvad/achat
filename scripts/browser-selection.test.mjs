// @vitest-environment node
import {execFileSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {ABOUT_ALL, changedSince, KEEP_THE_LOGIN, neededSince, usedBy, usualNames, whyRare, whyRun} from './browser/selection.mjs'

const NOW = Date.parse('2027-01-10')
const MANY = ['drafts', 'media', 'opening', 'place', 'reading', 'search']
const FEW = MANY.slice(1)
const touched = {at: '2027-01-01', scenarios: MANY, files: {'src/app/keepPlace.ts': ['place'], 'src/features/media/Picture.tsx': FEW, 'src/app/Timeline.tsx': MANY, 'src/chat/api.ts': [], 'public/sw/tap.js': ['media']}}
const uses = scenario => new Set([`scripts/browser/${scenario}.scenario.mjs`, 'scripts/browser/fixture.mjs', ...(FEW.includes(scenario) ? ['scripts/browser/asleep.mjs'] : []), ...(scenario === 'media' ? ['src/chat/photos.testing.ts'] : [])])
const whichRun = (changed, more = {}) => [...whyRun({rare: MANY, changed, uses, touched, now: NOW, ...more}).keys()].sort()

it('runs what a change is about: the scenario itself, what it’s made of, and the code that it’s about', () => {
  expect(whichRun([])).toEqual([])
  expect(whichRun(['scripts/browser/place.scenario.mjs'])).toEqual(['place'])
  expect(whichRun(['src/chat/photos.testing.ts'])).toEqual(['media'])
  expect(whichRun(['src/app/keepPlace.ts'])).toEqual(['place'])
  expect(whichRun(['public/sw/tap.js', 'src/app/keepPlace.ts'])).toEqual(['media', 'place'])
})

it('goes only by files that few scenarios have to do with: what most go through says nothing about any', () => {
  expect(whichRun(['src/features/media/Picture.tsx'])).toEqual(FEW)
  expect(whichRun(['scripts/browser/asleep.mjs'])).toEqual(FEW)
  expect(whichRun(['src/app/Timeline.tsx', 'scripts/browser/fixture.mjs'])).toEqual([])
  expect(whichRun(['src/app/Timeline.tsx', 'src/app/keepPlace.ts'])).toEqual(['place'])
})

it('runs all about the login for what keeps it, though many more go through that', () => {
  const rare = [...MANY, 'key-fetching-login']
  for (const path of KEEP_THE_LOGIN) expect(whichRun([path], {rare, touched: {...touched, scenarios: rare, files: {[path]: rare}}}), path).toEqual(['key-fetching-login'])
  expect(KEEP_THE_LOGIN.filter(path => !existsSync(path)), 'they’re still called that').toEqual([])
  expect(usualNames).toContain('key-fetching-login')
})

it('leaves to the round what nothing is known about', () => {
  expect(whichRun(['src/chat/api.ts', 'src/app/new.ts', 'src/styles.css', 'index.html', 'package.json', 'scripts/browser-test.mjs', 'scripts/browser/times.json', '.github/workflows/check.yml', 'docs/vision.md', 'worker/push.ts', 'src/app/keepPlace.test.tsx'])).toEqual([])
})

it('runs all for another engine, other packages, another way to build, and other rules for the page', () => {
  for (const path of ['engine/lock.json', 'pnpm-lock.yaml', 'vite.config.ts', 'public/_headers']) expect(whichRun(['src/app/keepPlace.ts', path]), path).toEqual(MANY)
  expect(ABOUT_ALL.filter(path => !existsSync(path)), 'they’re still called that').toEqual([])
})

it('runs what it can’t tell about: all if the record is old, and one that isn’t in it', () => {
  expect(whichRun([], {now: NOW + 13 * 24 * 3_600_000})).toEqual(MANY)
  expect(whichRun([], {touched: {...touched, scenarios: FEW}})).toEqual(['drafts'])
})

it('counts a file that was moved under both names, whatever it’s called', () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-selection-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.org', '-c', 'commit.gpgsign=false', ...args], {cwd: folder, encoding: 'utf8'}).trim()
  const save = () => { git('add', '-A'); git('commit', '--quiet', '-m', 'x'); return git('rev-parse', 'HEAD') }
  git('init', '--quiet')
  writeFileSync(join(folder, 'old “name”.ts'), 'the same')
  const before = save()
  renameSync(join(folder, 'old “name”.ts'), join(folder, 'new.ts'))
  save()
  expect(changedSince(before, folder).sort()).toEqual(['new.ts', 'old “name”.ts'])
  expect(changedSince('HEAD', folder)).toEqual([])
  expect(() => changedSince('0'.repeat(40), folder)).toThrow()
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

// A check of all browser tests chooses none, so it says nothing of whether choosing works.
it('chooses from the scenarios that are here, as check.yml has it done', () => {
  const needed = neededSince('HEAD')
  const always = usualNames.filter(name => !whyRare(readFileSync(`scripts/browser/${name}.scenario.mjs`, 'utf8')))
  expect(always.length).toBeGreaterThan(0)
  expect(needed).toEqual(expect.arrayContaining(always))
  expect(usualNames).toEqual(expect.arrayContaining(needed))
  expect(execFileSync(process.execPath, ['scripts/browser/parts.mjs', 'HEAD'], {encoding: 'utf8'})).toMatch(/^parts=\["1\/\d"/)
})

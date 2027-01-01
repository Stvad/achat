// Which scenarios a change needs. One that says `everyFewHours` runs in each round on `main` anyway (docs/browser-rounds.md), and for a change
// only if that touches what it's about. Each machine works this out for itself, so all have to get the same result.
import {execFileSync} from 'node:child_process'
import {readdirSync, readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import touched from './touched.json' with {type: 'json'}

export const all = readdirSync(import.meta.dirname).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
/** `stored-login` is only for `pnpm test:stored-login`, which builds achat with two engines first. */
export const usualNames = all.filter(name => name !== 'stored-login')

/** Why it's enough that this scenario runs in each round, or undefined: then it runs for every change. */
export const whyRare = text => /^export const everyFewHours = '(.+)'$/m.exec(text)?.[1]

/** What was recorded says nothing for sure about achat as it is much later. */
const GOOD_FOR_DAYS = 21
/** A file that more scenarios have to do with doesn't say which of them a change is about. */
const FEW = 5
/** What's in these reaches every part of achat, nothing says which, and only a browser shows what comes of it. */
export const ABOUT_ALL = ['engine/lock.json', 'pnpm-lock.yaml', 'vite.config.ts', 'public/_headers']
/** A fault in these can sign somebody out. Most scenarios go through them, but only `key-fetching-…` are about that. */
export const KEEP_THE_LOGIN = ['public/sw/login.js', 'src/engine/renewals.ts', 'src/engine/savedSession.ts', 'src/engine/soleTab.ts']

/** A file and all that it names, and what those name: whatever stands in quotes and is a file beside it. */
export const usedBy = (file, read) => {
  const found = new Set()
  const waiting = [file]
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    const text = found.has(path) ? null : read(path)
    if (text === null) continue
    found.add(path)
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue
    for (const [, name] of text.matchAll(/['"`]([\w@./-]+)['"`]/g)) {
      const beside = join(dirname(path), name)
      waiting.push(...['', '.ts', '.tsx'].map(end => beside + end))
    }
  }
  return found
}

/**
 * Why each of `rare` runs, by scenario. Those that are missing needn't.
 * `changed` are the files that differ from code that was checked. One that was moved counts under both names.
 * `now` is when the code is from: the same on every machine, whenever it starts.
 * `uses` is what a scenario is made of, and `touched` is touched.json.
 */
export const whyRun = ({rare, changed, uses, touched, now}) => {
  const why = new Map()
  const run = (scenarios, reason) => scenarios.forEach(scenario => why.has(scenario) || why.set(scenario, reason))
  const runIfFew = (scenarios, reason) => scenarios.length <= FEW && run(scenarios, reason)
  if (now - Date.parse(touched.at) > GOOD_FOR_DAYS * 24 * 3_600_000) run(rare, 'touched.json is too old')
  run(rare.filter(scenario => !touched.scenarios.includes(scenario)), 'touched.json doesn’t know it')
  for (const path of changed) {
    if (ABOUT_ALL.includes(path)) run(rare, `${path} is about all`)
    if (KEEP_THE_LOGIN.includes(path)) run(rare.filter(scenario => scenario.startsWith('key-fetching-')), `${path} keeps the login`)
    runIfFew(rare.filter(scenario => uses(scenario).has(path)), `it’s made of ${path}`)
    runIfFew(rare.filter(scenario => touched.files[path]?.includes(scenario)), `it’s about ${path}`)
  }
  return why
}

/** Fails if there's no such commit here: other machines may have it, and each has to choose the same. */
const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8', maxBuffer: 2 ** 28})
const pathsIn = text => text.split('\0').filter(Boolean)
/** A file that was moved counts under both names: the record knows only the old one. */
export const changedSince = (commit, cwd) => pathsIn(git(cwd, 'diff', '--name-only', '--no-renames', '-z', commit, 'HEAD'))
/** The names of all that the code here needs if `commit` was checked. `say` gets why. */
export const neededSince = (commit, say = () => {}) => {
  const fileOf = name => `scripts/browser/${name}.scenario.mjs`
  const files = new Set(pathsIn(git('.', 'ls-files', '-z'))) // a Mac's disk also opens exif.ts as Exif.ts
  const read = path => (files.has(path) ? readFileSync(path, 'utf8') : null)
  const rare = usualNames.filter(name => whyRare(read(fileOf(name))))
  const used = new Map(rare.map(name => [name, usedBy(fileOf(name), read)]))
  const why = whyRun({
    rare, uses: name => used.get(name), touched,
    changed: changedSince(commit, '.'),
    now: Number(git('.', 'log', '-1', '--format=%ct', 'HEAD')) * 1000,
  })
  for (const [name, reason] of why) say(`browser-test: ${name} runs for this change: ${reason}`)
  const left = rare.filter(name => !why.has(name))
  if (left.length) say(`browser-test: left to the next round on main, because this change touches nothing that only a few are about: ${left.join(', ')}`)
  return usualNames.filter(name => !left.includes(name))
}

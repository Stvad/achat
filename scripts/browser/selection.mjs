// Which scenarios a change needs. One that says `everyFewHours` runs each hour on `main` anyway (docs/browser-rounds.md), and for a change
// only if that may touch what it's about. In any doubt it runs. Each machine works this out for itself, so all have to get the same result.
import {dirname, join} from 'node:path'

/** Why it's enough that this scenario runs each hour, or undefined: then it runs for every change. */
export const whyRare = text => /^export const everyFewHours = '(.+)'$/m.exec(text)?.[1]

/** What was recorded says nothing for sure about achat as it is much later. */
const GOOD_FOR_DAYS = 21
/** Nothing in there gets into the app that these tests open, unless one of them or the build uses it. */
const APART = /^(docs|engine-tests|eslint-rules|merge|scripts|worker)\/|^\.github\/workflows\/(?!check\.yml$)|\.md$|^eslint\.config\.js$|\.(test|testing)\.[cm]?[jt]sx?$/
const RECORDED = /^(src|shared|public\/sw)\/|^public\/sw\.js$/
/** Starts the real Worker, which it doesn't name as a file beside it. */
const STARTS_WORKER = 'scripts/local-worker.mjs'
const IN_WORKER = /^(worker|shared)\//
/** Only spreads them over the machines. */
const TIMES = 'scripts/browser/times.json'

/** What `git diff --name-status --no-renames -z` says. Without renames, because a file that was moved counts under both names. */
export const readChanges = text => {
  const parts = text.split('\0').slice(0, -1)
  return parts.flatMap((status, i) => (i % 2 ? [] : [{path: parts[i + 1], isNew: status === 'A'}]))
}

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
 * `changed` is what differs from code that was checked: `{path, isNew}`. Null if that isn't known.
 * `everywhere` and `uses` are what the tests as a whole and each scenario are made of, and `touched` is touched.json.
 */
export const whyRun = ({rare, changed, everywhere, uses, touched, now = Date.now()}) => {
  const why = new Map()
  const run = (scenarios, reason) => scenarios.forEach(scenario => why.has(scenario) || why.set(scenario, reason))
  if (!changed) run(rare, 'nobody said what changed')
  else if (now - Date.parse(touched.at) > GOOD_FOR_DAYS * 24 * 3_600_000) run(rare, 'touched.json is too old')
  run(rare.filter(scenario => !touched.scenarios.includes(scenario)), 'touched.json doesn’t know it')
  for (const {path, isNew} of changed ?? []) {
    run(rare.filter(scenario => uses(scenario).has(path) || (IN_WORKER.test(path) && uses(scenario).has(STARTS_WORKER))), `it’s made of ${path}`)
    if (path === TIMES) continue
    if (everywhere.has(path)) run(rare, `all are made of ${path}`)
    else if (APART.test(path)) continue
    // Something that changed as well has to use a new file, and counts for it.
    else if (RECORDED.test(path) && isNew) continue
    else if (RECORDED.test(path) && touched.files[path]) run(rare.filter(scenario => touched.files[path].includes(scenario)), `it goes through ${path}`)
    else run(rare, `${path} can be about any`)
  }
  return why
}

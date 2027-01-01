// Which scenarios a change needs. One that says `everyFewHours` runs in each round on `main` anyway (docs/browser-rounds.md), and for a change
// only if that touches what it's about. Each machine works this out for itself, so all have to get the same result.
import {dirname, join} from 'node:path'

/** Why it's enough that this scenario runs in each round, or undefined: then it runs for every change. */
export const whyRare = text => /^export const everyFewHours = '(.+)'$/m.exec(text)?.[1]

/** What was recorded says nothing for sure about achat as it is much later. */
const GOOD_FOR_DAYS = 21
/** A file that more scenarios have to do with is about none of them. Those that run for every change go through it too. */
const FEW = 5
/** What's in these reaches every part of achat, nothing says which, and only a browser shows what comes of it. */
export const ABOUT_ALL = ['engine/lock.json', 'pnpm-lock.yaml', 'vite.config.ts', 'public/_headers']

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
    runIfFew(rare.filter(scenario => uses(scenario).has(path)), `it’s made of ${path}`)
    runIfFew(rare.filter(scenario => touched.files[path]?.includes(scenario)), `it’s about ${path}`)
  }
  return why
}

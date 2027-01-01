// How many machines the scenarios get, and which run on which. Each machine works this out for itself, so all have to get the same result.
//   node scripts/browser/parts.mjs <commit>   the parts that check.yml needs if that commit was checked, and without it for all scenarios
import {neededSince, usualNames} from './selection.mjs'
import tookBefore from './times.json' with {type: 'json'}

/** What isn't in `times` (times.json), by browser and scenario, counts as the longest. */
const secondsIn = times => {
  const longest = Math.max(1, ...Object.values(times).flatMap(each => Object.values(each)))
  return ({browserName, scenario}) => times[browserName]?.[scenario] ?? longest
}

/** More would be needed for only a few of all changes, and GitHub gives twenty machines for everything. */
const MOST = 5
const SECONDS_EACH = 1000
/** The parts for each of two browsers, such as 1/2 and 2/2, by how long `jobs` take in both. */
export const partsFor = (jobs, times) => {
  const seconds = jobs.map(secondsIn(times)).reduce((sum, each) => sum + each, 0)
  const parts = Math.min(MOST, Math.max(2, Math.ceil(seconds / SECONDS_EACH)))
  return Array.from({length: parts}, (_, i) => `${i + 1}/${parts}`)
}

/**
 * Part `part`, such as 2/6, of `jobs`, the longest first. All parts together are all jobs, and take about equally long.
 */
export const partOf = (jobs, part, times) => {
  const [nth, parts] = /^\d+\/\d+$/.test(part) ? part.split('/').map(Number) : []
  if (!(nth >= 1 && nth <= parts)) throw new Error(`There is no part ${part}.`)
  const secondsOf = secondsIn(times)
  const timed = jobs.map(job => ({job, name: `${job.browserName} ${job.scenario}`, seconds: secondsOf(job)}))
    .sort((a, b) => b.seconds - a.seconds || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const all = Array.from({length: parts}, () => ({seconds: 0, jobs: []}))
  for (const {job, seconds} of timed) {
    const least = all.reduce((one, other) => (other.seconds < one.seconds ? other : one))
    least.seconds += seconds
    least.jobs.push(job)
  }
  return all[nth - 1].jobs
}

if (import.meta.main) {
  const since = process.argv[2]
  const names = since ? neededSince(since) : usualNames
  console.log(`parts=${JSON.stringify(partsFor(names.flatMap(scenario => ['chromium', 'webkit'].map(browserName => ({browserName, scenario}))), tookBefore))}`)
}

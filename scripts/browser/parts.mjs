// Which scenarios run on which machine. Each machine works this out for itself, so all have to get the same result.

/**
 * Part `part`, such as 2/6, of `jobs`, the longest first. All parts together are all jobs, and take about equally long.
 * `times` says how many seconds a scenario took in each browser (times.json). What isn't in there counts as the longest.
 */
export const partOf = (jobs, part, times) => {
  const [nth, parts] = /^\d+\/\d+$/.test(part) ? part.split('/').map(Number) : []
  if (!(nth >= 1 && nth <= parts)) throw new Error(`There is no part ${part}.`)
  const longest = Math.max(1, ...Object.values(times).flatMap(each => Object.values(each)))
  const timed = jobs.map(job => ({job, name: `${job.browserName} ${job.scenario}`, seconds: times[job.browserName]?.[job.scenario] ?? longest}))
    .sort((a, b) => b.seconds - a.seconds || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const all = Array.from({length: parts}, () => ({seconds: 0, jobs: []}))
  for (const {job, seconds} of timed) {
    const least = all.reduce((one, other) => (other.seconds < one.seconds ? other : one))
    least.seconds += seconds
    least.jobs.push(job)
  }
  return all[nth - 1].jobs
}

const BROWSERS = ['chromium', 'webkit']
/** In which browsers a scenario runs, by what it says itself: `export const browsers = ['webkit']`. In both if it says nothing. */
export const browsersOf = text => {
  const [, said] = /^export const browsers = \[(.*)\](?: \/\/ .*)?$/m.exec(text) ?? []
  if (said === undefined) {
    if (/\bexport\b.*\bbrowsers\b/.test(text)) throw new Error('`browsers` has to be on a line of its own, like this: export const browsers = [\'webkit\']')
    return BROWSERS
  }
  const names = said.split(', ').map(name => /^'(\w+)'$/.exec(name)?.[1])
  if (names.some(name => !BROWSERS.includes(name))) throw new Error(`There is no such browser here: ${said}`)
  return names
}

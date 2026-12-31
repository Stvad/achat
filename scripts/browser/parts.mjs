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

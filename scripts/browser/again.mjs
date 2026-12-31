// How often a scenario runs in the pull request that adds or changes it. One that fails now and then mostly passes the first time, and then holds up
// everybody's changes: three of the four failures of 30 December were in scenarios at most a day old (#808).

/** Half of them with answers held back, always the same way, so that what fails here can be repeated elsewhere. Of a scenario that fails once in ten
 *  runs, nine in ten get noticed. */
const TIMES = 20
/** In one browser, for all that changed. They share three machines, and a run takes half a minute or more. */
const MOST = 60
const LEAST = 2

/** `changed` has the paths of all files that changed. */
export const runsAgain = (changed, scenarios, browserNames) => {
  const touched = scenarios.filter(name => changed.includes(`scripts/browser/${name}.scenario.mjs`))
  const times = Math.max(LEAST, Math.min(TIMES, 2 * Math.floor(MOST / touched.length / 2)))
  return Array.from({length: times}, (_, i) => (i % 2 ? (i + 1) / 2 : null))
    .flatMap(seed => touched.flatMap(scenario => browserNames.map(browserName => ({browserName, scenario, seed}))))
}

// How many jobs to run at once, by how busy the computer is: others may be testing on it too.
import {availableParallelism, cpus} from 'node:os'

/** Long enough for the last job's start to show. */
const LOOK_MS = 1000
/** The part of the processors' time that has to be left over before another job starts. */
const SPARE = 0.25

const PROCESSORS = availableParallelism()
const LEAST = Math.max(2, Math.floor(PROCESSORS / 2)) // a scenario mostly waits
const MOST = Math.max(LEAST, PROCESSORS)

const processorTimes = () => cpus().reduce(({idle, total}, {times}) =>
  ({idle: idle + times.idle, total: total + Object.values(times).reduce((sum, ms) => sum + ms)}), {idle: 0, total: 0})

/** Gives the part of the processors' time that nobody used since it was last asked. */
const watchProcessors = () => {
  let before = processorTimes()
  return () => {
    const now = processorTimes()
    const spare = now.total > before.total ? (now.idle - before.idle) / (now.total - before.total) : 0
    before = now
    return spare
  }
}

/** Runs all jobs in order: `least` at once whatever happens, and up to `most` while there's time to spare. */
export const runCrowd = async (jobs, {least = LEAST, most = MOST, spare = watchProcessors(), look = LOOK_MS} = {}) => {
  const waiting = [...jobs]
  const running = new Set()
  const results = []
  while (waiting.length) {
    // One at a time, so that the next look sees what the last one costs.
    const isQuiet = spare() >= SPARE
    if (running.size < least || (running.size < most && isQuiet)) {
      const run = waiting.shift()().then(result => {
        results.push(result)
        running.delete(run)
      })
      running.add(run)
    }
    if (running.size >= least) await new Promise(resolve => setTimeout(resolve, look))
  }
  await Promise.all(running)
  return results
}

/** Repeats a failed job, but only one in all: what a change breaks tends to fail in more places.
 *  `note` hears of a job that passed only then. */
export const withSecondTry = (job, note) => {
  let isLeft = true
  return async which => {
    if (await job(which)) return true
    if (!isLeft) return false
    isLeft = false
    const passed = await job(which, {isAgain: true})
    if (passed) note(which)
    return passed
  }
}

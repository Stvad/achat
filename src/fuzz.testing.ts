import fc from 'fast-check'
import {it} from 'vitest'

// How the random tests (`*.fuzz.test.ts`) run. See docs/fuzzing.md.

// Otherwise a list with `maxLength: 40` stops at 10.
fc.configureGlobal({defaultSizeToMaxWhenMaxSpecified: true})

const number = (name: string): number | undefined => {
  const given = process.env[name]
  if (!given) return undefined
  if (!Number.isFinite(Number(given))) throw new Error(`${name} must be a number, not ${given}`)
  return Number(given)
}

/** Any fixed number: the gate tries the same cases every time, so it can't fail at random. */
const GATE_SEED = 20261225
/** `round` is for one round of cases, and making a failing one small. Longer means that it hangs. `last` is for the case in which it's cut off. */
const LIMITS_MS = {round: 60_000, last: 30_000}
/** The real one: a case can have another in its place. */
const {setTimeout: startTimer, clearTimeout: endTimer} = globalThis
/** Why the rules after it can't be tried: a case of this file goes on, with its clock and globals. */
let neverEnds: string | null = null

/** `fc.assert` cuts off a round without waiting for the case in it. What this returns does, or that would go on beside the next test. */
const createRounds = <T>(property: fc.IProperty<T> | fc.IAsyncProperty<T>, limits: typeof LIMITS_MS) => {
  let last: {value: T; over: unknown} | undefined
  const run = property.run.bind(property) as (value: T) => unknown
  Object.assign(property, {run: (value: T) => {
    const over = run(value)
    last = {value, over}
    return over
  }})
  const isLastOver = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>(resolve => { timer = startTimer(() => resolve(false), limits.last) })
    return Promise.race([Promise.resolve(last?.over).then(() => true), late]).finally(() => endTimer(timer))
  }
  return async (parameters: fc.Parameters<T>) => {
    try {
      await fc.assert(property, {...parameters, interruptAfterTimeLimit: limits.round, markInterruptAsFailure: true})
    } catch (error) {
      if (await isLastOver()) throw error
      neverEnds = `This case never ends, so the rules after it are skipped: ${fc.stringify(last!.value)}`
      throw new Error(`${(error as Error).message}\n\n${neverEnds}`, {cause: error})
    }
  }
}

/**
 * A test that `property` holds. The gate tries `cases` cases, the same ones each time. With
 * `FUZZ_TIME_MS` it goes on with new ones for that long, in rounds of `cases`. The property gets one
 * case at a time and is always waited for, so it may replace globals.
 */
export const fuzz = <T>(name: string, cases: number, property: fc.IProperty<T> | fc.IAsyncProperty<T>, limits = LIMITS_MS): void => {
  const [budget, seed, path] = [number('FUZZ_TIME_MS'), number('FUZZ_SEED'), process.env.FUZZ_PATH || undefined]
  it(name, async ({skip}) => {
    if (budget === undefined || seed !== undefined) return void await fc.assert(property, {numRuns: cases, seed: seed ?? GATE_SEED, path, endOnFailure: path !== undefined, includeErrorInReport: true})
    if (neverEnds) skip(neverEnds)
    const tryRound = createRounds(property, limits)
    const end = performance.now() + budget
    do {
      await tryRound({numRuns: cases, includeErrorInReport: true})
      // Memory held weakly, such as happy-dom's documents, is given back only between two tasks.
      await new Promise(resolve => setImmediate(resolve))
    } while (performance.now() < end)
  }, (budget ?? 0) + 2 * LIMITS_MS.round)
}

/** From 0 to just under 1, all equally likely. `fc.double` is nearly always next to 0. */
export const share = fc.nat(9999).map(n => n / 10_000)

/** True, but now and then false: whether something works out. */
export const mostly = fc.integer({min: 0, max: 5}).map(n => n > 0)

/** For what's expected where the code under test catches everything. `rethrow` fails with the first that wasn't so. */
export const createCatcher = () => {
  const wrong: unknown[] = []
  return {
    expecting: (act: () => void) => {
      try {
        act()
      } catch (error) {
        wrong.push(error)
      }
    },
    rethrow: () => { if (wrong.length) throw wrong[0] },
  }
}

/** What a browser or server still has to answer, for tests that choose in which order it does. */
export const createAnswers = () => {
  const open: ((ok: boolean) => void)[] = []
  return {
    isOpen: () => open.length > 0,
    later: <T>(value: () => T) => new Promise<T>((resolve, reject) => open.push(ok => (ok ? resolve(value()) : reject(new Error('it failed'))))),
    answer: (pick: number, ok: boolean) => open.splice(pick % (open.length || 1), 1).forEach(act => act(ok)),
    /** All of it, and what is asked because of that. */
    answerAll: async (settle: () => Promise<unknown>) => {
      for (let i = 0; i < 300 && open.length; i++) {
        open.shift()!(true)
        await settle()
      }
    },
    /** Goes on until `work` is done. If that never happens, the case fails and is shown, where waiting for it would
     *  end only with the round, and say nothing. */
    answerUntil: async <T>(work: Promise<T>, settle: () => Promise<unknown>): Promise<T> => {
      let isDone = false
      work.then(() => { isDone = true }, () => { isDone = true })
      for (let i = 0; !isDone; i++) {
        if (i > 20_000) throw new Error(`It never ends, with ${open.length} requests to answer`)
        open.shift()?.(true)
        await settle()
      }
      return work
    },
  }
}

import fc from 'fast-check'
import {it} from 'vitest'

// How the random tests (`*.fuzz.test.ts`) run. See docs/fuzzing.md.

const number = (name: string): number | undefined => {
  const given = process.env[name]
  if (!given) return undefined
  if (!Number.isFinite(Number(given))) throw new Error(`${name} must be a number, not ${given}`)
  return Number(given)
}

/** Any fixed number: the gate tries the same cases every time, so it can't fail at random. */
const GATE_SEED = 20261225
/** For what a time budget leaves out: the last cases, and making a failing one small. */
const SPARE_MS = 120_000

/**
 * A test that `property` holds. The gate tries `cases` cases, the same ones each time. With
 * `FUZZ_TIME_MS` it goes on with new ones for that long, in rounds of `cases`. The property gets one
 * case at a time and is always waited for, so it may replace globals.
 */
export const fuzz = <T>(name: string, cases: number, property: fc.IProperty<T> | fc.IAsyncProperty<T>): void => {
  const [budget, seed, path] = [number('FUZZ_TIME_MS'), number('FUZZ_SEED'), process.env.FUZZ_PATH || undefined]
  it(name, async () => {
    if (budget === undefined || seed !== undefined) return void await fc.assert(property, {numRuns: cases, seed: seed ?? GATE_SEED, path, endOnFailure: path !== undefined})
    const end = performance.now() + budget
    do {
      await fc.assert(property, {numRuns: cases, interruptAfterTimeLimit: budget + SPARE_MS / 2})
      // Memory held weakly, such as happy-dom's documents, is given back only between two tasks.
      await new Promise(resolve => setImmediate(resolve))
    } while (performance.now() < end)
  }, (budget ?? 0) + SPARE_MS)
}

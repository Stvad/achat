import {afterAll} from 'vitest'

type Start = (act: (...given: unknown[]) => void, ms?: number, ...given: unknown[]) => ReturnType<typeof setTimeout>
type Timers = Record<'setTimeout' | 'setInterval', Start>

/** Follows the timers that begin there. What it returns ends those that are left. */
export const followTimers = (timers: Timers): (() => void) => {
  const left = new Set<ReturnType<typeof setTimeout>>()
  const {setTimeout: once, setInterval: often} = timers
  timers.setTimeout = Object.assign<Start, Start>((act, ms, ...given) => {
    const timer = once(() => {
      left.delete(timer)
      act(...given)
    }, ms)
    left.add(timer)
    return timer
  }, once) // with what Node has on it, for `promisify`
  timers.setInterval = (...given) => {
    const timer = often(...given)
    left.add(timer)
    return timer
  }
  return () => left.forEach(timer => clearTimeout(timer))
}

// For every test file (vitest.config.ts). A page that's closed has no timers any more. Here its timers went on after the file had ended, when `window` and all that's in
// it was gone, and failed the whole run although every test had passed.
afterAll(followTimers(globalThis as unknown as Timers))

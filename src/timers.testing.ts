import {afterAll} from 'vitest'

type Start = (act: (...given: unknown[]) => void, ms?: number, ...given: unknown[]) => ReturnType<typeof setTimeout>
type Timers = Record<'setTimeout' | 'setInterval', Start>

/** Follows the timers that begin there. What it returns ends those that are left, and any that begin later, as from a promise that was still under way. */
export const followTimers = (timers: Timers): (() => void) => {
  const left = new Set<ReturnType<typeof setTimeout>>()
  let isOver = false
  const {setTimeout: once, setInterval: often} = timers
  const follow = (timer: ReturnType<typeof setTimeout>) => {
    if (isOver) clearTimeout(timer)
    else left.add(timer)
    return timer
  }
  timers.setTimeout = Object.assign<Start, Start>((act, ms, ...given) => {
    const timer = once(() => {
      left.delete(timer)
      act(...given)
    }, ms)
    return follow(timer)
  }, once) // with what Node has on it, for `promisify`
  timers.setInterval = (...given) => follow(often(...given))
  return () => {
    isOver = true
    left.forEach(timer => clearTimeout(timer))
  }
}

// For every test file (vitest.config.ts): a page that's closed has no timers any more.
afterAll(followTimers(globalThis as unknown as Timers))

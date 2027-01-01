// Runs before every test file (vitest.config.ts).
import {afterAll, beforeEach, vi} from 'vitest'
import {followTimers} from './timers.testing'

// A page that's closed has no timers any more.
afterAll(followTimers(globalThis))

// Somebody has just turned to achat (src/app/attendance.ts).
beforeEach(() => void globalThis.dispatchEvent?.(new Event('wheel')))

/** Vitest looks again only every 50 ms, which was most of the time of many tests. With a faked clock it stays so, because each look moves that on by as much. */
const {waitFor} = vi
vi.waitFor = (look, given = {}) => waitFor(look, {interval: vi.isFakeTimers() ? 50 : 5, ...(typeof given === 'number' ? {timeout: given} : given)})

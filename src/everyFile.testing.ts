// Runs before every test file (vitest.config.ts).
import {afterAll, beforeEach} from 'vitest'
import {followTimers} from './timers.testing'

// A page that's closed has no timers any more.
afterAll(followTimers(globalThis))

// Somebody has just turned to achat (src/app/attendance.ts).
beforeEach(() => void globalThis.dispatchEvent?.(new Event('wheel')))

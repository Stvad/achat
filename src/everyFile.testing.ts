// Runs before every test file (vitest.config.ts).
import {afterAll} from 'vitest'
import {followTimers} from './timers.testing'

// A page that's closed has no timers any more.
afterAll(followTimers(globalThis))

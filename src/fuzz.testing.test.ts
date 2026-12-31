import fc from 'fast-check'
import {afterAll, afterEach, beforeEach, expect, it, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'

// New cases (`pnpm fuzz`) come to an end also in a test that has all the timers and the clock faked, where nobody lets the time between two rounds pass.

let cases = 0
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
afterAll(() => void vi.unstubAllEnvs())

vi.stubEnv('FUZZ_TIME_MS', '20')
fuzz('goes on with new cases for as long as it was told', 5, fc.property(fc.nat(), () => { cases++ }))
it('went on for more than one round', () => expect(cases).toBeGreaterThan(5))

import type fc from 'fast-check'
import {beforeEach, expect, it, vi} from 'vitest'

// What becomes of the case in which a round is out of time, after 50 ms here.

type Run = (test: {skip: (why: string) => void}) => Promise<void>
let tests: Run[]
let check: typeof fc
let fuzz: <T>(property: fc.IAsyncProperty<T>, limits?: {round: number; one: number}) => void
beforeEach(async () => {
  tests = []
  vi.stubEnv('FUZZ_TIME_MS', '1')
  vi.stubEnv('FUZZ_SEED', '')
  vi.resetModules()
  vi.doMock('vitest', () => ({it: (_: string, run: Run) => tests.push(run)}))
  const testing = await import('./fuzz.testing')
  check = (await import('fast-check')).default
  fuzz = (property, limits = {round: 50, one: 5000}) => testing.fuzz('a rule', 5, property, limits)
  return () => {
    vi.doUnmock('vitest')
    vi.unstubAllEnvs()
  }
})
const said = (run: Run, skip = vi.fn()) => run({skip}).then(() => null, (error: Error) => error.message)
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- fast-check goes by the real time

it('waits for it, so that it doesn’t go on beside the next test', async () => {
  let running = 0
  fuzz(check.asyncProperty(check.nat(), async () => {
    running++
    await later(120)
    running--
  }))
  const next = vi.fn(async () => {})
  fuzz(check.asyncProperty(check.nat(), next), {round: 60_000, one: 60_000})
  expect(await said(tests[0]!)).toMatch(/^Property interrupted after 1 tests\n/)
  expect(running).toBe(0)
  expect(await said(tests[1]!)).toBeNull()
  expect(next).toHaveBeenCalled()
})

it('says which one never ends, and tries nothing beside it, nor the rules after it', async () => {
  const begin = vi.fn(() => new Promise<void>(() => {}))
  fuzz(check.asyncProperty(check.integer({min: 4711, max: 5000}), begin), {round: 1000, one: 50})
  const next = vi.fn(async () => {})
  fuzz(check.asyncProperty(check.nat(), next))
  expect(await said(tests[0]!)).toMatch(/path: "0".*\nCounterexample: \[\d+\]\n.*\nGot error: Property timeout/)
  expect(begin).toHaveBeenCalledOnce()
  const skip = vi.fn(() => { throw new Error('skipped') }) // as the real one
  expect(await said(tests[1]!, skip)).toBe('skipped')
  expect(skip).toHaveBeenCalledOnce()
  expect(next).not.toHaveBeenCalled()
})

it('waits also where it was making a failing case smaller, and says what was wrong', async () => {
  let running = 0
  fuzz(check.asyncProperty(check.array(check.nat(), {minLength: 50, maxLength: 100}), async () => {
    running++
    await later(20)
    running--
    throw new Error('that’s wrong')
  }))
  expect(await said(tests[0]!)).toContain('that’s wrong')
  expect(running).toBe(0)
})

it('says what was wrong in the case in which the time was up', async () => {
  fuzz(check.asyncProperty(check.nat(), async () => {
    await later(120)
    throw new Error('that’s wrong')
  }))
  expect(await said(tests[0]!)).toContain('that’s wrong')
})

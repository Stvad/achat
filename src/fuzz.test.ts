import type fc from 'fast-check'
import {beforeEach, expect, it, vi} from 'vitest'

// What becomes of a case that a round leaves when it's cut off, after 50 ms here.

type Run = (test: {skip: (why: string) => void}) => Promise<void>
let tests: Run[]
let check: typeof fc
let fuzz: <T>(property: fc.IAsyncProperty<T>) => void
beforeEach(async () => {
  tests = []
  vi.stubEnv('FUZZ_TIME_MS', '1')
  vi.stubEnv('FUZZ_SEED', '')
  vi.resetModules()
  vi.doMock('vitest', () => ({it: (_: string, run: Run) => tests.push(run)}))
  const testing = await import('./fuzz.testing')
  check = (await import('fast-check')).default
  fuzz = property => testing.fuzz('a rule', 5, property, {round: 50, last: 200})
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
  fuzz(check.asyncProperty(check.nat(), next))
  expect(await said(tests[0]!)).toMatch(/^Property interrupted after 0 tests\n/)
  expect(running).toBe(0)
  expect(await said(tests[1]!)).toBeNull()
  expect(next).toHaveBeenCalled()
})

it('says which one never ends, and skips the rules after it', async () => {
  fuzz(check.asyncProperty(check.constant(4711), () => new Promise(() => {})))
  const next = vi.fn(async () => {})
  fuzz(check.asyncProperty(check.nat(), next))
  const message = await said(tests[0]!)
  expect(message).toMatch(/^Property interrupted after 0 tests\n/)
  expect(message).toContain('never ends, so the rules after it are skipped: [4711]')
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

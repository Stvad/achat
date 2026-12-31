import type fc from 'fast-check'
import {beforeEach, expect, it, vi} from 'vitest'

// What becomes of the case in which a round is out of time.

type Run = (test: {skip: (why: string) => void}) => Promise<void>
let tests: Run[]
let check: typeof fc
let fuzz: <T>(property: fc.IProperty<T> | fc.IAsyncProperty<T>) => void
/** What `fuzz` takes for the time. A round has 50 of it, and more never pass by themselves. */
let time = 0
beforeEach(async () => {
  tests = []
  vi.stubEnv('FUZZ_TIME_MS', '1')
  vi.stubEnv('FUZZ_SEED', '')
  vi.spyOn(performance, 'now').mockImplementation(() => time)
  vi.resetModules()
  vi.doMock('vitest', () => ({it: (_: string, run: Run) => tests.push(run)}))
  const {default: real} = await vi.importActual<{default: typeof fc}>('fast-check')
  check = {...real, timeout: vi.fn(real.timeout)}
  vi.doMock('fast-check', () => ({default: check}))
  const testing = await import('./fuzz.testing')
  fuzz = property => testing.fuzz('a rule', 5, property, {round: 50, one: 200})
  return () => {
    vi.doUnmock('vitest')
    vi.doUnmock('fast-check')
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  }
})
const said = (run: Run, skip = vi.fn()) => run({skip}).then(() => null, (error: Error) => error.message)
let running = 0
const take = async (ms: number) => {
  running++
  time += ms
  await new Promise(resolve => setImmediate(resolve))
  running--
}

it('waits for it, so that it doesn’t go on beside the next test', async () => {
  fuzz(check.asyncProperty(check.nat(), () => take(120)))
  const next = vi.fn(() => take(1))
  fuzz(check.asyncProperty(check.nat(), next))
  expect(await said(tests[0]!)).toMatch(/^Property interrupted after 1 tests\n/)
  expect(running).toBe(0)
  expect(await said(tests[1]!)).toBeNull()
  expect(next).toHaveBeenCalledTimes(5)
})

it('says which one never ends, and tries nothing beside it, nor the rules after it', async () => {
  const begin = vi.fn(() => new Promise<void>(() => {}))
  fuzz(check.asyncProperty(check.integer({min: 4711, max: 5000}), begin))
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
  const wrong = vi.fn(async () => {
    await take(20)
    throw new Error('that’s wrong')
  })
  fuzz(check.asyncProperty(check.array(check.nat(), {minLength: 50, maxLength: 100}), wrong))
  expect(await said(tests[0]!)).toContain('that’s wrong')
  expect([wrong.mock.calls.length, running]).toEqual([3, 0])
})

it('says what was wrong in the case in which the time was up', async () => {
  fuzz(check.asyncProperty(check.nat(), async () => {
    await take(120)
    throw new Error('that’s wrong')
  }))
  expect(await said(tests[0]!)).toContain('that’s wrong')
})

it('begins no timer for cases that nothing could interrupt anyway', async () => {
  fuzz(check.property(check.nat(), () => { time += 20 }))
  expect(await said(tests[0]!)).toMatch(/^Property interrupted after 3 tests\n/)
  expect(check.timeout).not.toHaveBeenCalled()
})

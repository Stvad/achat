import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createLooks} from './looks'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const never = () => new Promise<void>(() => {})

it('looks at each version once, and again only with another one to compare it with, or after a failure', async () => {
  const onDone = vi.fn()
  const looks = createLooks(onDone)
  const work = vi.fn(async () => {})
  looks.start('x', '$2', 'v1', work)
  expect(looks.isGoing('x', '$2')).toBe(true)
  await looks.settled()
  expect([looks.isGoing('x', '$2'), onDone.mock.calls.length]).toEqual([false, 1])
  looks.start('x', '$2', 'v1', work)
  looks.again()
  looks.start('x', '$2', 'v1', work)
  expect(work).toHaveBeenCalledTimes(1)
  looks.start('x', '$2', 'v0', work)
  expect(work).toHaveBeenCalledTimes(2)
  looks.start('x', '$3', 'v1', async () => { throw new Error('offline') })
  await looks.settled()
  looks.start('x', '$3', 'v1', work)
  expect(work, 'only once there’s a reason').toHaveBeenCalledTimes(2)
  looks.again()
  looks.start('x', '$3', 'v1', work)
  expect(work).toHaveBeenCalledTimes(3)
})

it('gives up what never ends, and says that it’s too late to change anything then', async () => {
  const looks = createLooks(() => {})
  let isLate = () => false
  looks.start('x', '$2', 'v1', late => { isLate = late; return never() })
  await vi.advanceTimersByTimeAsync(29_000)
  expect([looks.isGoing('x', '$2'), isLate()]).toEqual([true, false])
  await vi.advanceTimersByTimeAsync(1000)
  expect([looks.isGoing('x', '$2'), isLate()]).toEqual([false, true])
  await looks.settled()
})

it('is too late for one version once the next is being looked at', () => {
  const looks = createLooks(() => {})
  let isLate = () => false
  looks.start('x', '$2', 'v1', late => { isLate = late; return never() })
  looks.start('x', '$3', 'v1', never)
  expect([isLate(), looks.isGoing('x', '$2'), looks.isGoing('x', '$3')]).toEqual([true, false, true])
})

import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {until} from './until'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const ends = async (holds: () => boolean | Promise<boolean>) => {
  const ended = vi.fn()
  void until(holds, 5000).then(ended)
  await vi.advanceTimersByTimeAsync(4900)
  const before = ended.mock.calls.flat()
  await vi.advanceTimersByTimeAsync(200)
  return [before, ended.mock.calls.flat()]
}

it('looks again until it holds, or the time is over', async () => {
  let looks = 0
  expect(await ends(() => ++looks === 3)).toEqual([[true], [true]])
  expect(looks).toBe(3)
  const never = vi.fn(() => false)
  expect(await ends(never)).toEqual([[], [false]])
  never.mockClear()
  await vi.advanceTimersByTimeAsync(5000)
  expect(never, 'and stops looking').not.toHaveBeenCalled()
})

it('ends in time also when a look never does', async () => {
  expect(await ends(() => new Promise(() => {}))).toEqual([[], [false]])
})

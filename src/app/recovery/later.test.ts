import {afterEach, expect, it, vi} from 'vitest'
import {forgetPutOff, forgetPutOffOf, isPutOff, putOff} from './later'

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

it('puts one matter off for a week, for one person', async () => {
  vi.useFakeTimers()
  expect(isPutOff('@me:x', 'new')).toBe(false)
  putOff('@me:x', 'new')
  expect([isPutOff('@me:x', 'new'), isPutOff('@me:x', 'unsaved'), isPutOff('@you:x', 'new')]).toEqual([true, false, false])
  vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000)
  expect(isPutOff('@me:x', 'new')).toBe(false)
  putOff('@me:x', 'new')
  await forgetPutOff()
  expect(isPutOff('@me:x', 'new')).toBe(false)
})

it('forgets only the matter that was solved', () => {
  putOff('@me:x', 'unsaved')
  forgetPutOffOf('@me:x', 'unopened')
  expect(isPutOff('@me:x', 'unsaved')).toBe(true)
  forgetPutOffOf('@me:x', 'unsaved')
  expect(isPutOff('@me:x', 'unsaved')).toBe(false)
})

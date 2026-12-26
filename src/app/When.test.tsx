import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {Day, When} from './When'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = async (at: number) => {
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<><When at={at} />|<Day at={at} /></>))
  return {text: () => page.textContent, end: () => act(async () => root.unmount())}
}
const evening = new Date(2026, 0, 1, 23, 50)

it('is right after midnight too, in an achat that stays open', async () => {
  vi.useFakeTimers({now: evening})
  const {text, end} = await show(evening.getTime())
  expect(text()).toMatch(/11:50.*\|Today/)
  await act(async () => vi.advanceTimersByTime(11 * 60_000))
  expect(text()).toBe('Yesterday|Yesterday')
  await act(async () => vi.advanceTimersByTime(24 * 60 * 60_000))
  expect(text()).toBe('Thu|Thu, Jan 1')
  await end()
  expect(vi.getTimerCount()).toBe(0)
})

it('is right when a phone wakes up on another day, where timers stood still', async () => {
  vi.useFakeTimers({now: evening, toFake: ['Date']})
  const {text, end} = await show(evening.getTime())
  vi.setSystemTime(new Date(2026, 0, 2, 7))
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  expect(text()).toBe('Yesterday|Yesterday')
  await end()
})

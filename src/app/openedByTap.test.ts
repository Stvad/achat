import {afterEach, expect, it, vi} from 'vitest'
import {isOpenedByTap} from './openedByTap'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const keep = (answer: () => Promise<unknown>) => vi.stubGlobal('caches', {open: async () => ({match: answer})})
const tap = (ago: number, did = 'open') => ({at: performance.timeOrigin - ago, tried: [{did: 'focus'}, {did}]})
const told = (...taps: object[]) => {
  keep(async () => Response.json(taps))
  return isOpenedByTap()
}

it('knows a page that was opened by a tap', async () => {
  expect(await told(tap(60_000), tap(1500))).toBe(true)
})

it('knows other pages from it: long after a tap, before one, or when a tap only brought up a window', async () => {
  expect(await Promise.all([told(tap(60_000)), told(tap(-5000)), told(tap(1500, 'focus')), told()])).toEqual([false, false, false, false])
})

it('says no if the browser doesn’t answer or fails', async () => {
  keep(() => Promise.reject(new Error('no storage')))
  expect(await isOpenedByTap()).toBe(false)
  vi.useFakeTimers()
  keep(() => new Promise(() => {}))
  const asked = isOpenedByTap()
  await vi.advanceTimersByTimeAsync(1000)
  expect(await asked).toBe(false)
})

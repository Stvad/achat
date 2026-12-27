import {afterEach, beforeEach, expect, it, vi} from 'vitest'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** What it says if the channel answers after so many ms, or never. */
const saysAfter = async (ms: number | null) => {
  vi.stubGlobal('MessageChannel', class {
    port1 = {onmessage: () => {}}
    port2 = {postMessage: () => void (ms !== null && setTimeout(() => this.port1.onmessage(), ms))}
  })
  vi.resetModules() // the channel is opened with the module
  const {canStillDraw} = await import('./drawing')
  const says = canStillDraw()
  await vi.runAllTimersAsync()
  return says
}

it('says that the page can’t draw any more only if no answer comes, also right after the time is up', async () => {
  expect([await saysAfter(0), await saysAfter(null)]).toEqual([true, false])
  expect(await saysAfter(1001), 'a page that was busy until then gets to the timer first').toBe(true)
})

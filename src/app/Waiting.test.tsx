import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {Waiting} from './Waiting'

it('says how much has arrived, and offers to try again only once nothing has come for a while', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = (loaded: number | null) => act(async () => root.render(<Waiting what="Starting…" loaded={loaded} />))
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const words = () => document.body.textContent
  await show(null)
  expect(words()).toBe('Starting…')
  await show(0)
  expect(words(), 'nothing flashes by').toBe('Starting…')
  for (const percent of [1, 2, 3]) {
    await pass(14_000)
    await show(percent)
    expect(words()).toBe(`Loading achat, ${percent} %`)
  }
  await pass(15_000)
  expect(words()).toContain('Try again')
  await show(4)
  expect(words(), 'it goes on').toBe('Loading achat, 4 %')
  await show(100)
  expect(words(), 'the engine starts').toBe('Starting…')
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

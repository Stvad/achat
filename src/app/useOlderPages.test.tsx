import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {useOlderPages} from './Timeline'

afterEach(() => vi.unstubAllGlobals())

const load = vi.fn(async () => {})
const Room = () => {
  const [scroller, marker] = [useRef(null), useRef(null)]
  useOlderPages(scroller, marker, true, load)
  return <div ref={scroller}><p ref={marker} /></div>
}

it('goes on loading when a slow device reports in one go that the beginning was out of view and came into it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  type Report = (entries: {isIntersecting: boolean}[]) => void
  const watching = new Set<Report>()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: Report) {}
    observe() { watching.add(this.callback) }
    disconnect() { watching.delete(this.callback) }
  })
  const report = (...seen: boolean[]) => act(async () => [...watching].forEach(tell => tell(seen.map(isIntersecting => ({isIntersecting})))))
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Room />))
  await report(false)
  await report(true, false)
  const [first] = watching
  expect(load).not.toHaveBeenCalled()
  await report(false, true)
  expect(load).toHaveBeenCalledOnce()
  expect(watching.has(first), 'one that has reported something says no more until it changes').toBe(false)
  await report(false, true) // about the next page
  expect(load).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
  expect(watching.size).toBe(0)
})

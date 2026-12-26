import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {useNearView} from './useNearView'

afterEach(() => vi.unstubAllGlobals())

const Row = () => {
  const [ref, near] = useNearView<HTMLSpanElement>()
  return <span ref={ref}>{near ? 'near' : 'far'}</span>
}

it('hears that it’s near when a slow device reports several changes at once', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let report: (seen: boolean[]) => void = () => {}
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: {isIntersecting: boolean}[]) => void) { report = seen => callback(seen.map(isIntersecting => ({isIntersecting}))) }
    observe() {}
    disconnect() {}
  })
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<Row />))
  await act(async () => report([false]))
  expect(page.textContent).toBe('far')
  await act(async () => report([false, true]))
  expect(page.textContent).toBe('near')
  await act(async () => root.unmount())
})

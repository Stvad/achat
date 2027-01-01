import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {usePages} from './Timeline'

afterEach(() => {
  vi.unstubAllGlobals()
  load.mockClear()
})

const load = vi.fn(async () => {})
const Room = ({more = true}) => {
  const [scroller, marker] = [useRef(null), useRef(null)]
  const {failed} = usePages(scroller, marker, more, load)
  return <div ref={scroller}><p ref={marker} />{failed && 'failed'}</div>
}

/** Says to all who watch what they see. */
const observe = () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  type Report = (entries: {isIntersecting: boolean}[]) => void
  const watching = new Set<Report>()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: Report) {}
    observe() { watching.add(this.callback) }
    disconnect() { watching.delete(this.callback) }
  })
  return {watching, report: (...seen: boolean[]) => act(async () => [...watching].forEach(tell => tell(seen.map(isIntersecting => ({isIntersecting})))))}
}

it('says no more that loading failed once there’s nothing older', async () => {
  const {report} = observe()
  const page = document.createElement('div')
  const shown = createRoot(page)
  load.mockRejectedValueOnce(new Error('offline'))
  await act(async () => shown.render(<Room />))
  await report(true)
  expect(page.textContent).toBe('failed')
  await act(async () => shown.render(<Room more={false} />))
  expect(page.textContent).toBe('')
  await act(async () => shown.unmount())
})

it.each([['a little later', () => vi.advanceTimersByTimeAsync(5000)], ['once there’s a connection', async () => void dispatchEvent(new Event('online'))]])('tries again each time that failed, %s', async (_, wait) => {
  vi.useFakeTimers()
  const {report} = observe()
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Room />))
  for (let times = 1; times <= 3; times++) {
    load.mockRejectedValueOnce(new Error('offline'))
    await report(true)
    await report(true)
    expect(load).toHaveBeenCalledTimes(times)
    await act(wait)
  }
  await act(async () => root.unmount())
  vi.useRealTimers()
})

it('goes on loading when a slow device reports in one go that the beginning was out of view and came into it', async () => {
  const {watching, report} = observe()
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

it('waits with the next page until a tap is over, because what the last one brought doesn’t show before', async () => {
  const {report} = observe()
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Room />))
  dispatchEvent(new Event('pointerdown'))
  await report(true)
  await report(true)
  expect(load).toHaveBeenCalledOnce()
  await act(async () => void dispatchEvent(new Event('pointercancel')))
  await report(true)
  expect(load).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
})

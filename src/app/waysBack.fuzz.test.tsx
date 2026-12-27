import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {useSteadyScroll} from './steadyScroll'
import {useWaysBack} from './waysBack'

// Whatever order people follow quotes, scroll and go back in, while messages come and go: "Back" is there exactly as long
// as a place that they left is still below, and leads to the last of those.

type Step = {act: 'follow' | 'scroll'; to: number} | {act: 'remove'; from: number; count: number} | {act: 'back' | 'arrive' | 'newest'}
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 3, arbitrary: fc.record({act: fc.constant('follow' as const), to: fc.nat(39)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('scroll' as const), to: fc.integer({min: -8, max: 8})})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('remove' as const), from: fc.nat(39), count: fc.integer({min: 1, max: 8})})},
  {weight: 3, arbitrary: fc.constantFrom<Step>({act: 'back'}, {act: 'arrive'}, {act: 'newest'})},
)

/** With these, the view always begins and ends where a row does. */
const [HEIGHT, VIEW] = [100, 500]

fuzz('there’s a way back to each place that was left, until somebody is there again or it’s gone', 200, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let ids = Array.from({length: 40}, (_, i) => i)
  let next = ids.length
  let top = 0
  const most = () => Math.max(0, ids.length * HEIGHT - VIEW)
  const scrollTop = () => (top = Math.max(0, Math.min(top, most())))
  const idOf = (row: Element) => Number((row as HTMLElement).dataset.id)
  /** Where a message is in the view. */
  const at = (id: number) => ids.indexOf(id) * HEIGHT - scrollTop()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('.message') ? new DOMRect(0, at(idOf(this)), 300, HEIGHT) : new DOMRect(0, 0, 300, VIEW)
  })
  let steady!: ReturnType<typeof useSteadyScroll>
  let ways!: ReturnType<typeof useWaysBack>
  let scroller!: HTMLElement
  const Rows = ({ids}: {ids: readonly number[]}) => {
    const ref = useRef<HTMLDivElement | null>(null)
    steady = useSteadyScroll(ref, ids)
    ways = useWaysBack(steady, ids)
    const place = (found: HTMLDivElement | null) => {
      ref.current = found
      if (!found) return
      scroller = found
      Object.defineProperties(found, {
        clientHeight: {configurable: true, get: () => VIEW}, scrollHeight: {configurable: true, get: () => ids.length * HEIGHT},
        scrollTop: {configurable: true, get: scrollTop, set: (to: number) => { top = to }},
      })
    }
    return <div ref={place}><ol>{ids.map(id => <li key={id} className="message" data-id={id} />)}</ol></div>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = (now: number[]) => act(async () => root.render(<Rows ids={ids = now} />))
  /** The browser does, whenever the view has moved. */
  const tell = () => act(async () => {
    steady.onScroll()
    ways.forgetReached()
  })
  const onScreen = () => ids.filter(id => at(id) > -HEIGHT && at(id) <= VIEW).map(id => ({id, was: at(id)}))
  /** The first message of a place that's still there. */
  const stillIn = (place: ReturnType<typeof onScreen>) => place.find(({id}) => ids.includes(id))
  let left: ReturnType<typeof onScreen>[] = []
  try {
    await draw(ids)
    await tell()
    for (const step of steps) {
      if (step.act === 'follow') {
        const row = scroller.querySelectorAll<HTMLElement>('.message')[step.to]
        if (!row) continue
        left.push(onScreen())
        await act(async () => ways.leaveFor(row))
      } else if (step.act === 'scroll') scroller.scrollTop += step.to * HEIGHT
      else if (step.act === 'arrive') await draw([...ids, next++])
      else if (step.act === 'newest') await act(async () => steady.goToBottom())
      else if (step.act === 'remove') {
        const rest = ids.toSpliced(step.from, step.count)
        // Without any that was on the screen the list started anew, which `steadyScroll.fuzz.test.tsx` has.
        if (rest.length * HEIGHT > VIEW && onScreen().some(({id}) => rest.includes(id))) await draw(rest)
      } else if (ways.canGoBack) {
        const message = stillIn(left.pop()!)!
        await act(async () => ways.goBack())
        if (scrollTop() < most()) expect(at(message.id), 'where it was').toBe(message.was)
        else expect(at(message.id), 'or lower, at the end').toBeGreaterThanOrEqual(message.was)
      }
      if (step.act !== 'arrive' && step.act !== 'remove') await tell() // for those nothing may have moved
      left = scrollTop() === most() ? [] : left.filter(place => {
        const message = stillIn(place)
        return message && at(message.id) > message.was
      })
      expect(ways.canGoBack, `after ${JSON.stringify(step)}`).toBe(left.length > 0)
    }
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))

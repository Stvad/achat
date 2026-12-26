import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {useSteadyScroll} from './steadyScroll'

// A browser tells of a scroll a moment later. Whatever is drawn in between must leave the view where it would
// be if the browser had told at once.

interface Row {
  id: number
  height: number
}
type Step = {act: 'scroll' | 'taller'; by: number} | {act: 'arrive' | 'older' | 'grow'; height: number} | {act: 'goTo'; id: number} | {act: 'tell' | 'newest' | 'startOver'}

const VIEW = 400
let view = VIEW

/** jsdom has no layout, so this is one: rows below each other. */
const layOut = (scroller: HTMLElement) => {
  let top = 0
  const rows = () => [...scroller.querySelectorAll<HTMLElement>('.message')]
  const heightOf = (some: HTMLElement[]) => some.reduce((sum, row) => sum + Number(row.dataset.height), 0)
  const inside = (to: number) => Math.max(0, Math.min(to, heightOf(rows()) - view))
  Object.defineProperties(scroller, {
    clientHeight: {get: () => view},
    scrollHeight: {get: () => heightOf(rows())},
    scrollTop: {get: () => (top = inside(top)), set: (to: number) => { top = inside(to) }},
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === scroller) return new DOMRect(0, 0, 300, view)
    const all = rows()
    return new DOMRect(0, heightOf(all.slice(0, all.indexOf(this))) - scroller.scrollTop, 300, heightOf([this]))
  })
}

/** Where the view is after these steps, and whether it offers to go to the newest message. */
const after = async (steps: readonly Step[], {atOnce}: {atOnce: boolean}) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  view = VIEW
  let rows: Row[] = Array.from({length: 40}, (_, id) => ({id, height: 100})) // too many to get to the first
  let steady!: ReturnType<typeof useSteadyScroll>
  let element: HTMLDivElement | undefined
  const Rows = ({rows}: {rows: readonly Row[]}) => {
    const scroller = useRef<HTMLDivElement | null>(null)
    steady = useSteadyScroll(scroller, rows)
    const place = (found: HTMLDivElement | null) => {
      scroller.current = found
      if (found && !element) layOut(element = found)
    }
    return <div ref={place}><ol>{rows.map(({id, height}) => <li key={id} className="message" data-event={`$${id}`} data-height={height} />)}</ol></div>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = (next: Row[]) => act(async () => root.render(<Rows rows={rows = next} />))
  const tell = () => act(async () => steady.onScroll())
  try {
    await draw(rows)
    for (const step of steps) {
      if (step.act === 'scroll') {
        element!.scrollTop += step.by
        if (atOnce) await tell()
      } else if (step.act === 'arrive') await draw([...rows, {id: rows.at(-1)!.id + 1, height: step.height}])
      else if (step.act === 'older') await draw([{id: rows[0].id - 1, height: step.height}, ...rows])
      else if (step.act === 'grow') await draw(rows.map((row, i) => (i === 0 ? {...row, height: row.height + step.height} : row)))
      else if (step.act === 'startOver') await draw(Array.from({length: 60}, (_, i) => ({id: 1000 + i, height: 100})))
      else if (step.act === 'goTo') await act(async () => steady.goTo(element!.querySelector<HTMLElement>(`[data-event="$${step.id}"]`)!, 'top'))
      else if (step.act === 'taller') {
        view += step.by
        void element!.scrollTop // WebKit moves the view before it tells of its new height
      } else if (step.act === 'newest') await act(async () => steady.goToBottom())
      else await tell()
    }
    await tell()
    const {scrollHeight, clientHeight, scrollTop} = element!
    return {below: scrollHeight - clientHeight - scrollTop, away: steady.away, lost: steady.lost}
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}

it('leaves somebody where they scrolled when a message comes before the browser tells of it', async () => {
  expect(await after([{act: 'scroll', by: -200}, {act: 'arrive', height: 60}], {atOnce: false})).toMatchObject({below: 260, away: true})
})
it('also further up', async () => {
  const steps: Step[] = [{act: 'scroll', by: -200}, {act: 'tell'}, {act: 'scroll', by: -100}, {act: 'older', height: 60}]
  expect(await after(steps, {atOnce: false})).toMatchObject({below: 300, away: true})
})
it('also right after going to a message', async () => {
  expect(await after([{act: 'goTo', id: 20}, {act: 'scroll', by: -200}, {act: 'older', height: 60}], {atOnce: false}))
    .toEqual(await after([{act: 'goTo', id: 20}, {act: 'scroll', by: -200}], {atOnce: true}))
})
it('doesn’t take it for a scroll when the browser itself moves the view because that got taller', async () => {
  expect(await after([{act: 'taller', by: 150}, {act: 'arrive', height: 100}], {atOnce: false})).toMatchObject({below: 0, away: false})
})
it('nor when there’s less than before', async () => {
  expect(await after([{act: 'grow', height: -90}, {act: 'arrive', height: 60}], {atOnce: false})).toMatchObject({below: 0, away: false})
})
it('a scroll in a list that started over doesn’t make the lost place forgotten', async () => {
  const steps: Step[] = [{act: 'scroll', by: -200}, {act: 'tell'}, {act: 'startOver'}, {act: 'scroll', by: 150}, {act: 'arrive', height: 60}]
  expect(await after(steps, {atOnce: false})).toMatchObject({below: 60 * 100 + 60 - VIEW - 3550, away: true, lost: {eventId: '$34'}})
})

const height = fc.integer({min: 1, max: 300})
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({act: fc.constant('scroll' as const), by: fc.integer({min: -300, max: 300})}),
  fc.record({act: fc.constantFrom('arrive' as const, 'older' as const, 'grow' as const), height}),
  fc.record({act: fc.constantFrom('tell' as const, 'newest' as const)}),
)
fuzz('ends up in the same place, however late the browser tells of a scroll', 100, fc.asyncProperty(fc.array(step, {maxLength: 10}), async steps => {
  expect(await after(steps, {atOnce: false})).toEqual(await after(steps, {atOnce: true}))
}))

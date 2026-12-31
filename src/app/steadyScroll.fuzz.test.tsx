import {act, useLayoutEffect, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {describe, expect, it, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {BeforeDrawing, useSteadyScroll} from './steadyScroll'

// A browser tells of a scroll a moment later. Whatever is drawn in between must leave the view where it would
// be if the browser had told at once.

interface Row {
  id: number
  height: number
}
type Step = {act: 'scroll' | 'taller' | 'barGoes' | 'pageScrolls'; by: number} | {act: 'arrive' | 'older' | 'grow'; height: number} | {act: 'goTo'; id: number} | {act: 'remove'; ids: readonly number[]} | {act: 'comeBackTo'; many: number} | {act: 'line'; above: number | null} | {act: 'resize'; id: number; height: number} | {act: 'loads'; id: number; height: number; isTold: boolean} | {act: 'tell' | 'redraw' | 'newest' | 'startOver' | 'found' | 'leave' | 'comeBack' | 'goOn'}

const VIEW = 400
/** How high “New messages” is. */
const LINE = 30
let view = VIEW
/** How far below the window's top the conversation begins, as other things above it take space. */
let edge = 0
/** Where each row was at the end of the last `after`. */
let places: {id?: string; top: number; bottom: number}[] = []

/** jsdom has no layout, so this is one: rows below each other. */
const layOut = (scroller: HTMLElement, rounds: boolean) => {
  let top = 0
  const rows = () => [...scroller.querySelectorAll<HTMLElement>('li')]
  const heightOf = (some: HTMLElement[]) => some.reduce((sum, row) => sum + Number(row.dataset.height), 0)
  const inside = (to: number) => Math.max(0, Math.min(to, heightOf(rows()) - view))
  Object.defineProperties(scroller, {
    clientHeight: {get: () => view},
    scrollHeight: {get: () => heightOf(rows())},
    scrollTop: {get: () => (top = inside(top)), set: (to: number) => { top = rounds ? Math.trunc(inside(to)) : inside(to) }},
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === scroller) return new DOMRect(0, edge, 300, view)
    const all = rows()
    return new DOMRect(0, edge + heightOf(all.slice(0, all.indexOf(this))) - scroller.scrollTop, 300, heightOf([this]))
  })
}

/** Where the view is after these steps, and whether it offers to go to the newest message. */
const after = async (steps: readonly Step[], {atOnce, follows, lines = false, endsWithLine = false, rounds = false}: {atOnce: boolean; follows?: boolean; lines?: boolean; endsWithLine?: boolean; rounds?: boolean}) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    constructor(told: () => void) { settle = told }
    observe() {}
    disconnect() {}
  })
  view = VIEW
  edge = 100
  let settle = () => {}
  let rows: Row[] = Array.from({length: 40}, (_, id) => ({id, height: 100})) // too many to get to the first
  let steady!: ReturnType<typeof useSteadyScroll>
  let element: HTMLDivElement | undefined
  let isAway = false
  /** The row that “New messages” is above. */
  let line: number | null = null
  const Rows = ({rows, isAway, line}: {rows: readonly Row[]; isAway: boolean; line: number | null}) => {
    const scroller = useRef<HTMLDivElement | null>(null)
    steady = useSteadyScroll(scroller, rows, follows, isAway)
    const {settle} = steady
    useLayoutEffect(() => settle(), [settle, line]) // as in `Timeline`
    const place = (found: HTMLDivElement | null) => {
      scroller.current = found
      if (found && !element) layOut(element = found, rounds)
    }
    return <><BeforeDrawing look={steady.look} /><div ref={place}><ol>{rows.flatMap(({id, height}) => [...(id === line ? [<li key="line" className="unread-line" data-height={LINE} />] : []), <li key={id} {...(lines ? {className: 'happened'} : {className: 'message', 'data-event': `$${id}`})} data-height={height} />])}{endsWithLine && <li key="end" className="happened" data-height={100} />}</ol></div></>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = (next: Row[]) => act(async () => root.render(<Rows rows={rows = next} isAway={isAway} line={line} />))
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
      else if (step.act === 'remove') await draw(rows.filter(({id}) => !step.ids.includes(id)))
      else if (step.act === 'resize') await draw(rows.map(row => (row.id === step.id ? {...row, height: step.height} : row)))
      else if (step.act === 'redraw') await draw(rows) // with nothing new in the list
      else if (step.act === 'loads') { // such as an image, which no drawing tells of
        element!.querySelector<HTMLElement>(`[data-event="$${step.id}"]`)!.dataset.height = String(step.height)
        if (step.isTold) await act(async () => settle())
      } else if (step.act === 'startOver') await draw(Array.from({length: 60}, (_, i) => ({id: 1000 + i, height: 100})))
      else if (step.act === 'leave' || step.act === 'comeBack') {
        isAway = step.act === 'leave'
        await draw(rows)
      } else if (step.act === 'line') {
        // Neither from nor to between those on the screen: `opening.ts` never does that to somebody who's reading.
        const isInSight = (what: string) => {
          const at = element!.querySelector(what)?.getBoundingClientRect()
          return !!at && at.top > edge - 30 && at.top < edge + view
        }
        if (isInSight('.unread-line') || (step.above !== null && isInSight(`[data-event="$${step.above}"]`))) continue
        // As with `barGoes`: when the line goes from above, the browser moves the view to the end, and nobody can know any more that somebody scrolled.
        if (line !== null && step.above === null && element!.scrollHeight - element!.clientHeight - element!.scrollTop <= LINE) await tell()
        line = step.above
        await draw(rows)
      } else if (step.act === 'comeBackTo') {
        isAway = false
        const {id} = rows.at(-1)!
        await draw([...rows, ...Array.from({length: step.many}, (_, i) => ({id: id + 1 + i, height: 100}))])
      } else if (step.act === 'goOn') await act(async () => steady.goOn())
      else if (step.act === 'found') await act(async () => steady.goTo(element!.querySelector<HTMLElement>('[data-event="$1020"]')!, steady.lost!.top))
      else if (step.act === 'goTo') await act(async () => steady.goTo(element!.querySelector<HTMLElement>(`[data-event="$${step.id}"]`)!, 'top'))
      else if (step.act === 'taller') {
        view += step.by
        void element!.scrollTop // WebKit moves the view before it tells of its new height
      } else if (step.act === 'barGoes') {
        // Then the browser moves the view to the end, and nobody can know any more that somebody scrolled.
        if (element!.scrollHeight - element!.clientHeight - element!.scrollTop <= step.by) await tell()
        edge -= step.by
        view += step.by
        await tell() // browsers do, before they tell of a new size: of their own move to the end too, if there's less below now
        await act(async () => settle())
      } else if (step.act === 'pageScrolls') {
        edge -= step.by
        vi.stubGlobal('scrollY', step.by)
        await act(async () => settle())
      } else if (step.act === 'newest') await act(async () => steady.goToBottom())
      else await tell()
    }
    await tell()
    const {scrollHeight, clientHeight, scrollTop} = element!
    const topOf = (id: number) => element!.querySelector(`[data-event="$${id}"]`)?.getBoundingClientRect().top
    places = [...element!.querySelectorAll<HTMLElement>('li')].map(row => ({id: row.dataset.event, ...row.getBoundingClientRect().toJSON() as {top: number; bottom: number}}))
    return {isAtStart: scrollTop < 1, below: scrollHeight - clientHeight - scrollTop, away: steady.away, lost: steady.lost, isLost: steady.isLost(), isStopped: steady.isStopped(), topOf20: topOf(20), topOfFound: topOf(1020)}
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
it('keeps the lines for what happened in place too, where there’s no message on screen', async () => {
  expect(await after([{act: 'scroll', by: -200}, {act: 'tell'}, {act: 'older', height: 60}], {atOnce: true, lines: true})).toMatchObject({below: 200, away: true})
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

describe('what’s being read stays where it is in the window when something above the conversation', () => {
  const start: Step[] = [{act: 'goTo', id: 20}, {act: 'scroll', by: -30}, {act: 'tell'}]
  it.each([['goes', 86], ['comes', -86]])('%s', async (_, by) => {
    const {topOf20} = await after(start, {atOnce: true})
    expect(await after([...start, {act: 'barGoes', by}], {atOnce: true})).toMatchObject({topOf20})
  })
  it.each([81, 85])('goes while somebody reads just above the end, %d px from it', async below => {
    const near: Step[] = [{act: 'scroll', by: -below}, {act: 'tell'}]
    expect(await after([...near, {act: 'barGoes', by: 86}], {atOnce: true})).toMatchObject({below, away: true})
  })
  it.each([86, -86])('changes just when somebody scrolls away from where they were sent, by %d px', async by => {
    const scrolled: Step[] = [{act: 'goTo', id: 20}, {act: 'scroll', by: -200}]
    const {topOf20} = await after(scrolled, {atOnce: true})
    expect(await after([...scrolled, {act: 'barGoes', by}], {atOnce: false})).toMatchObject({topOf20})
  })
  it('comes right after somebody went to a message, which stays in sight, and goes again', async () => {
    const {topOf20} = await after([start[0]], {atOnce: true})
    const comes: Step[] = [start[0], {act: 'barGoes', by: -86}]
    expect(await after(comes, {atOnce: true})).toMatchObject({topOf20: 100 + 86 + 60})
    expect(await after([...comes, {act: 'barGoes', by: 86}], {atOnce: true})).toMatchObject({topOf20})
  })
  it('comes while the place is being looked for that was lost, even one that began above the edge', async () => {
    const above: Step[] = [{act: 'goTo', id: 20}, {act: 'scroll', by: 130}, {act: 'tell'}, {act: 'startOver'}]
    const {lost} = await after(above, {atOnce: true})
    expect(lost!.top).toBeLessThan(100)
    expect(await after([...above, {act: 'found'}, {act: 'barGoes', by: -86}], {atOnce: true})).toMatchObject({topOfFound: lost!.top})
  })
  it('goes right after somebody went to a message', async () => {
    const {topOf20} = await after([start[0]], {atOnce: true})
    expect(topOf20).toBe(100 + 60)
    expect(await after([start[0], {act: 'barGoes', by: 86}], {atOnce: true})).toMatchObject({topOf20})
  })
  it('goes while the place is being looked for that was lost', async () => {
    const {lost} = await after([...start, {act: 'startOver'}], {atOnce: true})
    expect(lost).not.toBeNull()
    expect(await after([...start, {act: 'startOver'}, {act: 'barGoes', by: 86}, {act: 'found'}], {atOnce: true})).toMatchObject({topOfFound: lost!.top})
  })
})
it('stays where somebody reads while all that was on the screen is deleted bit by bit', async () => {
  // 20 to 24 are on the screen. They go in two steps.
  const reading: Step[] = [{act: 'scroll', by: -1600}, {act: 'tell'}, {act: 'remove', ids: [20, 21, 22]}]
  const {below} = await after(reading, {atOnce: true})
  expect(await after([...reading, {act: 'remove', ids: [23, 24]}], {atOnce: true})).toMatchObject({lost: null, away: true, below: below - 200})
})
it('goes back to the same place when messages are deleted near the start, and older ones come', async () => {
  // Of what was on the screen only 6 is left. Without enough above it can't stay where it was, until there is again.
  const steps: Step[] = [{act: 'scroll', by: -3300}, {act: 'tell'}, {act: 'remove', ids: [0, 1, 2, 3, 4, 5, 7]}, ...Array.from({length: 6}, () => ({act: 'older', height: 100}) as const)]
  const {below} = await after(steps, {atOnce: true})
  expect(await after([...steps, {act: 'remove', ids: [6]}], {atOnce: true})).toMatchObject({lost: null, below})
})
it('notices that the list started over also when a line that came into sight outlives it', async () => {
  // 34 to 38 are on the screen, and the line only once two of them are gone.
  const steps: Step[] = [{act: 'scroll', by: -250}, {act: 'tell'}, {act: 'remove', ids: [35, 36]}]
  expect((await after([...steps, {act: 'startOver'}], {atOnce: true, endsWithLine: true})).lost).not.toBeNull()
})
it('doesn’t add up what the browser rounds, as Safari does, when notices above come and go', async () => {
  const start: Step[] = [{act: 'goTo', id: 20}, {act: 'scroll', by: 10}, {act: 'tell'}]
  // Each time another message is the first one in sight, and so the measure.
  const comeAndGo: Step[] = Array.from({length: 24}, (_, i) => ({act: 'barGoes', by: i % 2 ? 86.4 : -86.7}))
  const topOf24 = async (steps: Step[]) => {
    await after(steps, {atOnce: true, rounds: true})
    return places.find(({id}) => id === '$24')!.top
  }
  expect(Math.abs(await topOf24([...start, ...comeAndGo]) - await topOf24(start))).toBeLessThan(1)
})
it('keeps the place when the line moves from above to below, which leaves the list as high as it was', async () => {
  const start: Step[] = [{act: 'line', above: 3}, {act: 'goTo', id: 20}, {act: 'scroll', by: -30}]
  const {topOf20} = await after([...start, {act: 'tell'}], {atOnce: true})
  expect(await after([...start, {act: 'tell'}, {act: 'line', above: 36}], {atOnce: true})).toMatchObject({topOf20})
  expect(await after([...start, {act: 'line', above: 36}], {atOnce: false}), 'also while somebody scrolls').toMatchObject({topOf20})
})
it('goes by a message that’s still on the screen when the line comes above it just as somebody scrolls', async () => {
  const start: Step[] = [{act: 'goTo', id: 20}, {act: 'scroll', by: 90}]
  const {topOf20} = await after(start, {atOnce: true})
  expect(await after([...start, {act: 'line', above: 20}], {atOnce: false})).toMatchObject({topOf20})
})
it.each([
  ['above a message that left the screen by that', 230, 2, 20], ['between that and what’s on the screen now', 223, 3, 25],
  ['below, where the screen was', -300, 3, 19], ['between what’s on the screen now and where it was', -300, 3, 17],
])('keeps the place when somebody scrolls farther than the screen is high, just before the line comes %s', async (_, by, times, above) => {
  const steps: Step[] = [{act: 'goTo', id: 20}, {act: 'tell'}, ...Array.from({length: times}, () => ({act: 'scroll', by}) as const), {act: 'line', above}]
  expect(await after(steps, {atOnce: false, follows: false})).toEqual(await after(steps, {atOnce: true, follows: false}))
})
describe('just as somebody scrolls, before the browser tells of it,', () => {
  const start: Step[] = [{act: 'goTo', id: 20}, {act: 'tell'}]
  const same = async (steps: Step[]) => expect((await after(steps, {atOnce: false, follows: false})).topOf20).toBe((await after(steps, {atOnce: true, follows: false})).topOf20)
  it.each([-50, -900])('an image above loads and then an older message comes: that keeps the place, too (%d px)', by =>
    same([...start, {act: 'scroll', by}, {act: 'loads', id: 3, height: 300, isTold: false}, {act: 'older', height: 60}]))
  it('something above comes after an older message did the last time: the place is the new one', () =>
    same([...start, {act: 'scroll', by: -9999}, {act: 'older', height: 600}, {act: 'tell'}, {act: 'scroll', by: -9999}, {act: 'barGoes', by: -86}]))
  it('an image loads in a message that they scrolled past: the place is one that’s still in sight', () =>
    same([...start, {act: 'scroll', by: 250}, {act: 'loads', id: 19, height: 250, isTold: true}]))
  it('something else is drawn, and an image loads once they scrolled on: the place is the last one', () =>
    same([...start, {act: 'scroll', by: -300}, {act: 'redraw'}, {act: 'scroll', by: -200}, {act: 'loads', id: 3, height: 300, isTold: true}]))
})
it('lets an iPhone move the whole page to make room for its keyboard', async () => {
  const start: Step[] = [{act: 'scroll', by: -300}, {act: 'tell'}]
  const {below} = await after(start, {atOnce: true})
  expect(await after([...start, {act: 'pageScrolls', by: 80}], {atOnce: true})).toMatchObject({below})
})
it('still follows new messages at the end when something above the conversation goes', async () => {
  expect(await after([{act: 'barGoes', by: 86}, {act: 'arrive', height: 60}], {atOnce: false})).toMatchObject({below: 0, away: false})
})

it('stays where somebody reads at the end when that’s not the newest message, and more is loaded below', async () => {
  const toEnd: Step[] = [{act: 'goTo', id: 20}, {act: 'tell'}, {act: 'scroll', by: 9999}, {act: 'tell'}]
  expect(await after([...toEnd, {act: 'arrive', height: 60}, {act: 'arrive', height: 70}], {atOnce: true, follows: false})).toMatchObject({below: 130, away: true})
  expect(await after([...toEnd.slice(0, -1), {act: 'arrive', height: 60}], {atOnce: false, follows: false})).toMatchObject({below: 60, away: true})
  expect(await after([...toEnd, {act: 'taller', by: -150}, {act: 'arrive', height: 60}], {atOnce: true, follows: false})).toMatchObject({below: 210, away: true})
})

describe('while something may be missed', () => {
  const arrive = (many: number): Step[] => Array.from({length: many}, () => ({act: 'arrive', height: 100}))
  /** 39 was the last one before, and 40 is the first one missed. */
  const top = (id: number) => places.find(row => row.id === `$${id}`)!.top - 100
  it('follows the end only as far as the first message that comes stays in sight', async () => {
    expect(await after([{act: 'leave'}, ...arrive(2)], {atOnce: true})).toMatchObject({below: 0, away: false})
    expect(await after([{act: 'leave'}, ...arrive(20)], {atOnce: true})).toMatchObject({away: true, isStopped: true})
    expect(top(40)).toBe(60)
  })
  it('stays there once it’s over, until something says where to go on', async () => {
    const steps: Step[] = [{act: 'leave'}, ...arrive(2), {act: 'comeBack'}, ...arrive(20)]
    expect(await after(steps, {atOnce: true})).toMatchObject({isStopped: true})
    expect(top(40)).toBe(60)
    expect(await after([...steps, {act: 'goOn'}, ...arrive(1)], {atOnce: true})).toMatchObject({isStopped: false, away: true})
    expect(top(40)).toBe(60)
    expect(await after([...steps, {act: 'newest'}, ...arrive(1)], {atOnce: true})).toMatchObject({isStopped: false, below: 0})
  })
  it('follows again if it all fitted', async () => {
    expect(await after([{act: 'leave'}, ...arrive(1), {act: 'comeBack'}, {act: 'goOn'}, ...arrive(20)], {atOnce: true})).toMatchObject({below: 0, away: false})
  })
  it('leaves somebody alone who had scrolled up, or does it then', async () => {
    const up: Step[] = [{act: 'scroll', by: -300}, {act: 'tell'}]
    expect(await after([...up, {act: 'leave'}, ...arrive(5)], {atOnce: true})).toMatchObject({below: 800, isStopped: false})
    expect(await after([{act: 'leave'}, ...up, ...arrive(5)], {atOnce: true})).toMatchObject({below: 800, isStopped: false})
    expect(await after([{act: 'leave'}, up[0], ...arrive(5)], {atOnce: false})).toMatchObject({below: 800, isStopped: false})
  })
  it('goes by the one before when the last one is deleted', async () => {
    await after([{act: 'leave'}, {act: 'remove', ids: [38, 39]}, ...arrive(20)], {atOnce: true})
    expect(top(38)).toBe(60) // here the next ones get the free ids
  })
  it('looks for the place when the list starts over, and still knows that it was at the end', async () => {
    const startsOver: Step[] = [{act: 'leave'}, ...arrive(1), {act: 'startOver'}]
    expect(await after(startsOver, {atOnce: true})).toMatchObject({lost: {eventId: '$37'}})
    expect(await after([...startsOver, {act: 'found'}], {atOnce: true})).toMatchObject({lost: null, isStopped: true, away: true})
  })
  // `Timeline` tells at once how far somebody has read, before `lost` is drawn.
  it.each([['', false], [', also when a line for what happened outlives the list', true]])('still knows that the place is lost when it’s over before it was found%s', async (_, endsWithLine) => {
    const steps: Step[] = [{act: 'leave'}, {act: 'startOver'}, {act: 'comeBack'}, {act: 'goOn'}]
    const {lost, ...rest} = await after(steps, {atOnce: true, endsWithLine})
    expect(lost).not.toBeNull()
    expect(rest).toMatchObject({isLost: true, isStopped: false})
    expect(await after([...steps, {act: 'found'}, ...arrive(1)], {atOnce: true, endsWithLine})).toMatchObject({lost: null, isLost: false, isStopped: false, away: true, topOfFound: lost!.top})
  })
  it('follows the end again when the place wasn’t found, because it was over by then', async () => {
    const steps: Step[] = [{act: 'leave'}, {act: 'startOver'}, {act: 'comeBack'}, {act: 'goOn'}, {act: 'newest'}, ...arrive(20)]
    expect(await after(steps, {atOnce: true})).toMatchObject({lost: null, isStopped: false, below: 0, away: false})
  })
  it('stays at that place too if it’s at the end of the new list', async () => {
    const steps: Step[] = [{act: 'leave'}, {act: 'startOver'}, {act: 'found'}, {act: 'comeBack'}]
    expect(await after([...steps.slice(0, 2), {act: 'remove', ids: Array.from({length: 38}, (_, i) => 1022 + i)}, ...steps.slice(2), ...arrive(20)], {atOnce: true})).toMatchObject({away: true, isStopped: true})
    expect(top(1022), '20 and 21 are above it').toBe(200)
    await after([...steps.slice(0, 2), {act: 'remove', ids: Array.from({length: 38}, (_, i) => 1022 + i)}, ...steps.slice(2), {act: 'taller', by: -100}, ...arrive(20)], {atOnce: true})
    expect(top(1022), 'with the keyboard open').toBe(60)
  })
  it('stays where it was sent while more comes, and what’s there grows', async () => {
    // From 36 on, all of it fits.
    const steps: Step[] = [{act: 'leave'}, {act: 'goTo', id: 36}]
    await after([...steps, {act: 'resize', id: 38, height: 300}], {atOnce: true})
    expect(top(36)).toBe(60)
    await after([...steps, ...arrive(20)], {atOnce: true})
    expect(top(36)).toBe(60)
    await after([...steps, {act: 'taller', by: -100}, ...arrive(20)], {atOnce: true})
    expect(top(40), 'with the keyboard open it’s at the end again').toBe(60)
  })
  it('goes where it’s sent when the list has started over', async () => {
    expect(await after([{act: 'leave'}, {act: 'startOver'}, {act: 'goTo', id: 1020}], {atOnce: true})).toMatchObject({lost: null, isStopped: false, away: true})
    expect(top(1020)).toBe(60)
    expect(await after([{act: 'leave'}, {act: 'startOver'}, {act: 'newest'}], {atOnce: true})).toMatchObject({lost: null, below: 0})
  })
  it('stops at the first one missed also if the end had been gone to meanwhile', async () => {
    const {below} = await after([{act: 'leave'}, ...arrive(20), {act: 'newest'}, ...arrive(20)], {atOnce: true})
    expect(below).toBeGreaterThan(1000)
    expect(top(60)).toBe(60)
  })
  it.each<[string, Step[]]>([['the end', [{act: 'newest'}]], ['the end by scrolling', [{act: 'scroll', by: -300}, {act: 'tell'}, {act: 'scroll', by: 300}, {act: 'tell'}]]])('stops there too when it all comes at once with the news that it’s over, after going to %s', async (_, steps) => {
    expect(await after([{act: 'leave'}, ...steps, {act: 'comeBackTo', many: 20}], {atOnce: true})).toMatchObject({isStopped: true})
    expect(top(40)).toBe(60)
  })
  it('has nothing to do with an older place', async () => {
    const steps: Step[] = [{act: 'goTo', id: 20}, ...arrive(3)]
    expect(await after([{act: 'leave'}, ...steps], {atOnce: true, follows: false})).toEqual(await after(steps, {atOnce: true, follows: false}))
  })
})

const height = fc.integer({min: 1, max: 300})
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({act: fc.constant('scroll' as const), by: fc.integer({min: -300, max: 300})}),
  fc.record({act: fc.constantFrom('arrive' as const, 'older' as const, 'grow' as const), height}),
  fc.record({act: fc.constant('barGoes' as const), by: fc.constantFrom(-86, 86)}),
  fc.record({act: fc.constantFrom('tell' as const, 'newest' as const, 'redraw' as const)}),
  fc.record({act: fc.constant('line' as const), above: fc.option(fc.integer({min: 0, max: 39}))}),
)
fuzz('ends up in the same place, however late the browser tells of a scroll', 100, fc.asyncProperty(fc.array(step, {maxLength: 10}), fc.boolean(), async (more, follows) => {
  const steps = follows ? more : [{act: 'goTo', id: 20} as const, {act: 'tell'} as const, ...more] // around an old message, it goes to that one first
  expect(await after(steps, {atOnce: false, follows})).toEqual(await after(steps, {atOnce: true, follows}))
}))

const id = fc.integer({min: 8, max: 32})
const happening: fc.Arbitrary<Step> = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('remove' as const), ids: fc.uniqueArray(id, {minLength: 1, maxLength: 4})})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('resize' as const), id, height})},
  {weight: 1, arbitrary: fc.record({act: fc.constantFrom('arrive' as const, 'older' as const), height})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('line' as const), above: fc.option(id)})},
)
fuzz('keeps something of what’s on the screen where it is, whatever is deleted, comes or changes its height around it', 200, fc.asyncProperty(fc.integer({min: 0, max: 350}), fc.array(happening, {minLength: 1, maxLength: 12}), async (by, steps) => {
  const start: Step[] = [{act: 'goTo', id: 18}, {act: 'scroll', by}, {act: 'tell'}]
  const seen = await after([...start, ...steps.slice(0, -1)], {atOnce: true})
  const onScreen = places.filter(({top, bottom}) => bottom > edge && top < edge + view)
  const now = await after([...start, ...steps], {atOnce: true})
  const last = steps.at(-1)!
  const isStill = ({id}: {id?: string}) => !(last.act === 'remove' && last.ids.some(gone => id === `$${gone}`))
  const kept = onScreen.filter(isStill)
  // Without any of them the list has started over. At either end there may be too little to keep the place.
  if (seen.lost || !kept.length || [seen, now].some(({isAtStart, below}) => isAtStart || below < 1)) return
  expect(now.lost).toBeNull()
  // When one between two others goes, one of them has to move.
  expect(kept.filter(({id, top}) => places.find(row => row.id === id)?.top === top), 'all of it moved').not.toEqual([])
}))

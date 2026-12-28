import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {useSwipe} from './gestures'

const QUIET_MS = 150
let root: Root
let time = 0
let swiped: number[] = []
const Row = ({n}: {n: number}) => <li {...useSwipe(() => swiped.push(n))}><p /><pre /></li>

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}) // `fuzz` needs the clock itself
  root = createRoot(document.body.appendChild(document.createElement('ol')))
  await act(async () => root.render(<><Row n={0} /><Row n={1} /></>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const rows = () => [...document.querySelectorAll('li')]
const pulled = () => rows().flatMap((row, n) => (row.dataset.swipe ? [n] : []))

/** One `wheel`: how far the fingers went, how long after the one before, and which message was under the mouse. */
type Step = {right: number; down: number; after: number; row: number; inCode: boolean; how: object}
const roll = ({right, down, after, row, inCode, how}: Step) => {
  time += after
  vi.advanceTimersByTime(after)
  const event = new WheelEvent('wheel', {bubbles: true, cancelable: true, deltaX: -right, deltaY: down})
  for (const [name, value] of Object.entries({...how, timeStamp: time})) Object.defineProperty(event, name, {value})
  const before = swiped.length
  rows()[row]!.querySelector(inCode ? 'pre' : 'p')!.dispatchEvent(event)
  return {prevented: event.defaultPrevented, swiped: swiped.slice(before)}
}
/** Nothing of the case before may go on in the next. */
const rest = () => {
  time += 1000
  vi.advanceTimersByTime(1000)
  swiped = []
}

const mostly = <T,>(usual: T, ...others: T[]) => fc.oneof({weight: 12, arbitrary: fc.constant(usual)}, {weight: 1, arbitrary: fc.constantFrom(...others)})
const step: fc.Arbitrary<Step> = fc.record({
  right: fc.oneof({weight: 3, arbitrary: fc.integer({min: 0, max: 60})}, fc.integer({min: -80, max: 150})),
  down: fc.oneof({weight: 3, arbitrary: fc.integer({min: -8, max: 8})}, fc.integer({min: -120, max: 120})),
  after: fc.oneof({weight: 8, arbitrary: fc.integer({min: 1, max: QUIET_MS})}, fc.integer({min: QUIET_MS + 1, max: 400})),
  row: mostly(0, 1),
  inCode: mostly(false, true),
  how: mostly<object>({}, {ctrlKey: true}, {shiftKey: true}, {deltaMode: 1}),
})
const sum = (steps: readonly Step[], way: 'right' | 'down') => steps.reduce((all, one) => all + one[way], 0)

fuzz('a touchpad swipes a message at most once for each movement, and only the one it began on', 300, fc.property(fc.array(step, {maxLength: 25}), steps => {
  rest()
  let movement: Step[] = []
  let count = 0
  for (const [i, one] of steps.entries()) {
    if (i === 0 || one.after > QUIET_MS) [movement, count] = [[], 0]
    movement.push(one)
    const {prevented, swiped: now} = roll(one)
    const [first] = movement as [Step]
    const belongs = one.row === first.row && !first.inCode
    if (!belongs) expect(prevented, 'only the message it began on may hold the page').toBe(false)
    expect(pulled().every(n => n === first.row && !first.inCode), 'only that one is pulled').toBe(true)
    if (now.length === 0) continue
    count += now.length
    expect(count).toBe(1)
    expect(now).toEqual([first.row])
    expect(belongs).toBe(true)
    expect(prevented, 'or the browser goes back, too').toBe(true)
    expect(pulled()).toEqual([])
    expect(movement.length).toBeGreaterThan(1)
    expect(movement.every(({how}) => Object.keys(how).length === 0)).toBe(true)
    expect(sum(movement, 'right')).toBeGreaterThanOrEqual(100)
    expect(Math.abs(sum(movement, 'down'))).toBeLessThanOrEqual(sum(movement, 'right'))
  }
  vi.advanceTimersByTime(QUIET_MS)
  expect(pulled(), 'it goes back by itself').toEqual([])
}))

const plain = {row: 0, inCode: false, how: {}}
const soon = fc.integer({min: 1, max: QUIET_MS})

fuzz('a movement to the right swipes exactly when it goes far enough', 200, fc.property(fc.array(fc.record({right: fc.integer({min: 11, max: 60}), after: soon}), {minLength: 2, maxLength: 12}), steps => {
  rest()
  for (const one of steps) roll({...plain, ...one, down: 0})
  expect(swiped).toEqual(steps.reduce((all, {right}) => all + right, 0) >= 100 ? [0] : [])
}))

fuzz('scrolling up and down goes on, whatever comes after its beginning', 200, fc.property(
  fc.integer({min: 11, max: 120}), fc.constantFrom(-1, 1), fc.array(fc.record({right: fc.integer({min: -60, max: 60}), more: fc.integer({min: 0, max: 60}), after: soon}), {maxLength: 15}),
  (begins, way, steps) => {
    rest()
    expect(roll({...plain, right: 0, down: begins * way, after: 1}).prevented).toBe(false)
    for (const {right, more, after} of steps) expect(roll({...plain, right, down: (Math.abs(right) + more) * way, after}).prevented && right > 0).toBe(false)
    expect(swiped).toEqual([])
  },
))

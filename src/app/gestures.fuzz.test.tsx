import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {useSwipe} from './gestures'

const QUIET_MS = 150
/** So long after the last movement, the fingers count as lifted. */
const REST_MS = 300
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
const pulled = () => rows().flatMap(({dataset: {swipe}}, n) => (swipe ? [{n, swipe}] : []))

/** One `wheel`: how far the fingers went, how long after the one before, and which message was under the mouse. */
type Step = {right: number; down: number; after: number; row: number; inCode: boolean; how: {momentum?: boolean}}
const wait = (ms: number) => {
  time += ms
  vi.advanceTimersByTime(ms)
}
const roll = ({right, down, row, inCode, how}: Omit<Step, 'after'>) => {
  const event = new WheelEvent('wheel', {bubbles: true, cancelable: true, deltaX: -right, deltaY: down})
  for (const [name, value] of Object.entries({momentum: false, ...how, timeStamp: time})) Object.defineProperty(event, name, {value})
  rows()[row]!.querySelector(inCode ? 'pre' : 'p')!.dispatchEvent(event)
  return event.defaultPrevented
}
/** Nothing of the case before may go on in the next. */
const rest = () => {
  wait(1000)
  swiped = []
}

const mostly = <T,>(usual: T, ...others: T[]) => fc.oneof({weight: 12, arbitrary: fc.constant(usual)}, {weight: 1, arbitrary: fc.constantFrom(...others)})
const step: fc.Arbitrary<Step> = fc.record({
  right: fc.oneof({weight: 3, arbitrary: fc.integer({min: 0, max: 60})}, fc.integer({min: -80, max: 150})),
  down: fc.oneof({weight: 3, arbitrary: fc.integer({min: -8, max: 8})}, fc.integer({min: -120, max: 120})),
  after: fc.oneof({weight: 8, arbitrary: fc.integer({min: 1, max: QUIET_MS})}, fc.integer({min: QUIET_MS + 1, max: 500})),
  row: mostly(0, 1),
  inCode: mostly(false, true),
  how: mostly<object>({}, {ctrlKey: true}, {shiftKey: true}, {deltaMode: 1}, {momentum: true}),
})
const sum = (steps: readonly {right: number}[]) => steps.reduce((all, {right}) => all + right, 0)

fuzz('a touchpad does what a message shows when the fingers are lifted, and only to the one it began on', 300, fc.property(fc.array(step, {maxLength: 25}), steps => {
  rest()
  let movement: Step[] = []
  for (const [i, one] of steps.entries()) {
    const [shown] = pulled()
    swiped = []
    wait(one.after)
    const isLifted = !!shown && pulled().length === 0
    expect(isLifted, 'by resting').toBe(!!shown && one.after >= REST_MS)
    expect(swiped).toEqual(isLifted && shown.swipe === 'ready' ? [shown.n] : [])
    if (i === 0 || one.after > QUIET_MS && pulled().length === 0 || movement.at(-1)!.how.momentum && !one.how.momentum) movement = []
    movement.push(one)

    const [before] = pulled()
    swiped = []
    const isPrevented = roll(one)
    expect(swiped).toEqual(one.how.momentum && before?.swipe === 'ready' ? [before.n] : [])
    if (one.how.momentum) expect(pulled()).toEqual([])
    const [first] = movement as [Step]
    if (first.inCode) expect(isPrevented).toBe(false)
    for (const {n, swipe} of pulled()) {
      expect(isPrevented || one.inCode && one.row !== first.row, 'or the browser goes back, too').toBe(true)
      expect([n, first.inCode]).toEqual([first.row, false])
      expect(movement.every(({how}) => Object.keys(how).length === 0)).toBe(true)
      if (swipe === 'pulling') continue
      expect(movement.length).toBeGreaterThan(1)
      expect(sum(movement)).toBeGreaterThanOrEqual(100)
    }
  }
  wait(REST_MS)
  expect(pulled(), 'it goes back by itself').toEqual([])
}))

const plain = {row: 0, inCode: false, how: {}}
const soon = fc.integer({min: 1, max: QUIET_MS})

fuzz('a movement to the right swipes exactly when it goes far enough', 200, fc.property(fc.array(fc.record({right: fc.integer({min: 11, max: 60}), after: soon}), {minLength: 2, maxLength: 12}), steps => {
  rest()
  for (const {right, after} of steps) {
    wait(after)
    roll({...plain, right, down: 0})
  }
  expect(swiped).toEqual([])
  wait(REST_MS)
  expect(swiped).toEqual(sum(steps) >= 100 ? [0] : [])
}))

/** Fingers that get faster, perhaps a little slower again, and are lifted, and then what a touchpad still sends: each step a little smaller, until there's nothing left or somebody touches it again. */
const swipe = fc.record({
  fingers: fc.tuple(fc.uniqueArray(fc.integer({min: 11, max: 60}), {minLength: 9, maxLength: 15}), fc.integer({min: 0, max: 3})).map(([all, slower]) => {
    const faster = [2, 7, ...all.sort((a, b) => a - b)]
    return [...faster, ...Array.from({length: slower}, (_, i) => Math.round(faster.at(-1)! * .95 ** (i + 1)))]
  }),
  slows: fc.double({min: .9, max: .95, noNaN: true}),
  touchedAfter: fc.integer({min: 8, max: 60}),
  pause: fc.integer({min: 16, max: 60}),
})
fuzz('one swipe after the other counts, also while the first still runs out', 200, fc.property(fc.array(swipe, {minLength: 1, maxLength: 4}), fc.boolean(), (all, says) => {
  rest()
  for (const [i, {fingers, slows, touchedAfter, pause}] of all.entries()) {
    wait(pause)
    for (const right of fingers) {
      roll({...plain, right, down: 0, how: {momentum: says ? false : undefined}})
      wait(16)
    }
    expect(swiped.length, 'not before the fingers are lifted').toBe(i)
    let right = fingers.at(-1)!
    for (let rolled = 0; rolled < touchedAfter && right >= 1; rolled++) {
      right *= slows
      expect(roll({...plain, right: Math.round(right), down: 0, how: {momentum: says || undefined}})).toBe(true)
      wait(16)
      if (says || rolled >= 7) expect(swiped.length, 'soon after').toBe(i + 1)
    }
  }
}))

fuzz('scrolling up and down goes on, whatever comes after its beginning', 200, fc.property(
  fc.integer({min: 11, max: 120}), fc.constantFrom(-1, 1), fc.array(fc.record({right: fc.integer({min: -60, max: 60}), more: fc.integer({min: 0, max: 60}), after: soon}), {maxLength: 15}),
  (begins, way, steps) => {
    rest()
    expect(roll({...plain, right: 0, down: begins * way})).toBe(false)
    for (const {right, more, after} of steps) {
      wait(after)
      expect(roll({...plain, right, down: (Math.abs(right) + more) * way})).toBe(false)
    }
    wait(REST_MS)
    expect(swiped).toEqual([])
  },
))

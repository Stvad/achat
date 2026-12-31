import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {useDoubleTap, useHold} from './gestures'

let root: Root
let time = 0
let doubled = 0
const Bubble = () => <div {...useDoubleTap(() => { doubled++ }, useHold(() => {}))}><p /><button /></div>

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}) // `fuzz` needs the clock itself
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<Bubble />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const send = (type: string, x: number, {on = 'p', ...more}: PointerEventInit & {on?: string} = {}) => {
  const event = new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: x, ...more})
  document.querySelector(on)!.dispatchEvent(Object.defineProperty(event, 'timeStamp', {value: time}))
}
const wait = (ms: number) => {
  time += ms
  vi.advanceTimersByTime(ms)
}
const press = (x: number, {ms = 50, moves = 0, up = 'pointerup', ...more}: {ms?: number; moves?: number; up?: string; on?: string} & PointerEventInit = {}) => {
  send('pointerdown', x, more)
  if (moves) send('pointermove', x + moves, more)
  wait(ms)
  send(up, x + moves, more)
}

let at = 100
/** What ends a row of taps. */
const BETWEEN = {
  elsewhere: () => { at += 200 },
  pause: () => wait(400),
  held: () => press(at, {ms: 450}),
  moved: () => press(at, {moves: 11}),
  cancelled: () => press(at, {up: 'pointercancel'}),
  mouse: () => press(at, {pointerType: 'mouse'}),
  button: () => press(at, {on: 'button'}),
  'two fingers': () => {
    send('pointerdown', at)
    press(at + 60, {isPrimary: false, pointerId: 2})
    send('pointerup', at)
  },
}
const tap = fc.record({after: fc.integer({min: 0, max: 399}), ms: fc.integer({min: 0, max: 449}), moves: fc.integer({min: 0, max: 10}), x: fc.integer({min: 0, max: 20})})
const row = fc.record({taps: fc.array(tap, {maxLength: 5}), then: fc.constantFrom(...Object.keys(BETWEEN) as (keyof typeof BETWEEN)[])})

fuzz('counts each row of quick taps in one place once, and nothing else', 400, fc.property(fc.array(row, {maxLength: 6}), rows => {
  wait(5000)
  doubled = 0
  for (const {taps, then} of rows) {
    for (const {after, x, ...how} of taps) {
      wait(after)
      press(at + x, how)
    }
    if (taps.length >= 2) wait(400) // what follows sooner goes on with it, wherever it hits
    BETWEEN[then]()
  }
  expect(doubled).toBe(rows.filter(({taps}) => taps.length >= 2).length)
}))

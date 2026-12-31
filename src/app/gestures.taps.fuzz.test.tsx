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

const wait = (ms: number) => {
  time += ms
  vi.advanceTimersByTime(ms)
}
interface Touch {after: number; ms: number; x: number; moves: number; how: 'tap' | 'cancelled' | 'mouse' | 'button' | 'two fingers'}
const send = (type: string, x: number, {on = 'p', ...more}: PointerEventInit & {on?: string} = {}) => {
  const event = new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: x, ...more})
  document.querySelector(on)!.dispatchEvent(Object.defineProperty(event, 'timeStamp', {value: time}))
}
const does = ({after, ms, x, moves, how}: Touch) => {
  const more = how === 'mouse' ? {pointerType: 'mouse'} : how === 'button' ? {on: 'button'} : {}
  wait(after)
  send('pointerdown', x, more)
  if (how === 'two fingers') send('pointerdown', x + 60, {isPrimary: false, pointerId: 2})
  if (moves) send('pointermove', x + moves, more)
  wait(ms)
  if (how === 'two fingers') send('pointerup', x + 60, {isPrimary: false, pointerId: 2})
  send(how === 'cancelled' ? 'pointercancel' : 'pointerup', x + moves, more)
}

const touch: fc.Arbitrary<Touch> = fc.record({
  after: fc.oneof({weight: 4, arbitrary: fc.integer({min: 20, max: 390})}, fc.integer({min: 410, max: 2000})),
  ms: fc.oneof({weight: 5, arbitrary: fc.integer({min: 10, max: 440})}, fc.integer({min: 460, max: 900})),
  x: fc.oneof({weight: 5, arbitrary: fc.integer({min: 100, max: 115})}, fc.constant(300)),
  moves: fc.oneof({weight: 5, arbitrary: fc.integer({min: 0, max: 9})}, fc.integer({min: 12, max: 80})),
  how: fc.oneof({weight: 8, arbitrary: fc.constant('tap' as const)}, fc.constantFrom('cancelled', 'mouse', 'button', 'two fingers')),
})
const isTap = ({ms, moves, how}: Touch) => how === 'tap' && ms < 450 && moves <= 10
const goesOn = (before: Touch, next: Touch) => next.after < 400 && Math.abs(before.x + before.moves - next.x - next.moves) <= 40

/** Said of whole rows of taps, where the code counts one after the other. */
const rowsOf = (touches: readonly Touch[]) => touches.reduce<Touch[][]>((rows, each, i) => {
  if (!isTap(each)) return [...rows, []]
  const before = touches[i - 1]
  const row = before && isTap(before) && goesOn(before, each) ? rows.pop()! : []
  return [...rows, [...row, each]]
}, [])

fuzz('counts each row of quick taps in one place once, and nothing else', 400, fc.property(fc.array(touch, {maxLength: 12}), touches => {
  wait(5000)
  doubled = 0
  touches.forEach(does)
  expect(doubled).toBe(rowsOf(touches).filter(({length}) => length >= 2).length)
}))

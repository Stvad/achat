import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {useHold, useSwipe} from './gestures'

const [onHold, onSwipe] = [vi.fn(), vi.fn()]
const Row = () => <li {...useSwipe(onSwipe)}><p {...useHold(onHold)} /><pre /><dialog /></li>
let element: HTMLElement
const pointer = (type: string, pointerId: number, clientX: number) =>
  act(async () => void element.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: 'touch', isPrimary: true, pointerId, clientX})))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.clearAllMocks()
  const container = document.body.appendChild(document.createElement('div'))
  await act(async () => createRoot(container).render(<><Row /><Row /></>))
  element = container.querySelector('p')!
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('is no longer a long press once the finger moves', async () => {
  await pointer('pointerdown', 1, 5)
  await pointer('pointermove', 1, 40)
  vi.advanceTimersByTime(1000)
  expect(onHold).not.toHaveBeenCalled()
})

it('takes no notice of a mouse, which seems to move when the page scrolls under it', async () => {
  await pointer('pointerdown', 1, 5)
  await pointer('pointermove', 2, 40)
  vi.advanceTimersByTime(1000)
  expect(onHold).toHaveBeenCalledOnce()
})

it('counts only the finger that began a swipe', async () => {
  await pointer('pointerdown', 1, 50)
  await pointer('pointermove', 2, 150)
  await pointer('pointerup', 1, 50)
  expect(onSwipe).not.toHaveBeenCalled()
  await pointer('pointerdown', 1, 50)
  await pointer('pointermove', 1, 150)
  await pointer('pointerup', 1, 150)
  expect(onSwipe).toHaveBeenCalledOnce()
})

describe('on a touchpad', () => {
  let time = 0
  /** Fingers that move to the right scroll to the left. */
  const wheel = (right: number, {down = 0, after = 16, on = element, ...rest}: {down?: number; after?: number; on?: Element} & WheelEventInit = {}) => {
    time += after
    vi.advanceTimersByTime(after)
    const event = new WheelEvent('wheel', {bubbles: true, cancelable: true, deltaX: -right, deltaY: down, ...rest})
    // The keys too: the DOM of these tests leaves them out of a `WheelEvent`.
    for (const [name, value] of Object.entries({...rest, timeStamp: time})) Object.defineProperty(event, name, {value})
    on.dispatchEvent(event)
    return event
  }
  const row = () => element.closest('li')!
  beforeEach(() => { time += 100_000 })

  it('swipes once, however far it rolls on', () => {
    wheel(40)
    expect(row().dataset.swipe).toBe('pulling')
    expect(parseFloat(row().style.getPropertyValue('--swipe'))).toBeGreaterThan(0)
    wheel(40)
    expect(onSwipe).not.toHaveBeenCalled()
    wheel(40)
    expect(onSwipe).toHaveBeenCalledOnce()
    expect(row().dataset.swipe).toBeUndefined()
    for (let i = 0; i < 20; i++) expect(wheel(40).defaultPrevented, 'or the browser would go back').toBe(true)
    expect(onSwipe).toHaveBeenCalledOnce()
    for (let i = 0; i < 3; i++) wheel(40, {after: i ? 16 : 500})
    expect(onSwipe).toHaveBeenCalledTimes(2)
  })

  it('goes back when it stops too early, and begins anew', () => {
    wheel(80)
    vi.advanceTimersByTime(500)
    expect(row().dataset.swipe).toBeUndefined()
    wheel(80, {after: 500})
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('can be taken back', () => {
    wheel(80)
    wheel(-70)
    wheel(80)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('leaves scrolling alone, also when it turns sideways or comes to another message', () => {
    expect(wheel(5, {down: 40}).defaultPrevented).toBe(false)
    wheel(300)
    wheel(300, {on: document.querySelectorAll('p')[1]!})
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it.each([['to the left', -300, {}], ['pinching', 300, {ctrlKey: true}], ['a wheel with Shift', 300, {shiftKey: true}], ['a wheel that counts lines', 300, {deltaMode: 1}]])('is not %s', (_, right, how) => {
    wheel(right, how)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it.each(['pre', 'dialog'])('leaves a %s in it alone', tag => {
    expect(wheel(300, {on: row().querySelector(tag)!}).defaultPrevented).toBe(false)
    expect(onSwipe).not.toHaveBeenCalled()
  })
})

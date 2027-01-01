import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {useDoubleTap, useHold, useSwipe} from './gestures'

const [onHold, onSwipe, onDoubleTap] = [vi.fn(), vi.fn(), vi.fn()]
const Row = ({canSwipe = true}) => <li {...useSwipe(canSwipe ? onSwipe : null)}><p {...useDoubleTap(onDoubleTap, useHold(onHold))}><a href="#/" data-hold>link</a><b>word</b><i data-own-taps><u /></i><button /><input /><textarea /><select /><summary /><label /><audio /><video /><dialog><s /></dialog></p><pre /><dialog /></li>
let element: HTMLElement
let root: Root
const pointer = (type: string, pointerId: number, clientX: number) =>
  act(async () => void element.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: 'touch', isPrimary: true, pointerId, clientX})))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.clearAllMocks()
  const container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  await act(async () => root.render(<><Row /><Row /></>))
  element = container.querySelector('p')!
})
afterEach(() => {
  vi.runOnlyPendingTimers() // or a swipe goes on in the next test
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('is no longer a long press once the finger moves', async () => {
  await pointer('pointerdown', 1, 5)
  await pointer('pointermove', 1, 40)
  vi.advanceTimersByTime(1000)
  expect(onHold).not.toHaveBeenCalled()
})

it.each([['before', 400], ['after', 460]])('opens once where the browser says itself that it was held, %s our own timer', async (_, ms) => {
  const says = () => act(async () => void element.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true})))
  await pointer('pointerdown', 1, 5)
  vi.advanceTimersByTime(ms)
  await says()
  vi.advanceTimersByTime(1000)
  expect(onHold).toHaveBeenCalledOnce()
  await pointer('pointerup', 1, 5)
  await act(async () => void element.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'mouse'})))
  await says()
  expect(onHold).toHaveBeenCalledTimes(2)
})

it('doesn’t also press what was held, where the browser makes a click of lifting the finger, but does the next time', async () => {
  const link = element.querySelector('a')!
  const click = async () => {
    const event = new MouseEvent('click', {bubbles: true, cancelable: true})
    await act(async () => void link.dispatchEvent(event))
    return event.defaultPrevented
  }
  await act(async () => void link.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 5})))
  vi.advanceTimersByTime(1000)
  expect(onHold).toHaveBeenCalledOnce()
  await pointer('pointerup', 1, 5)
  expect([await click(), await click()]).toEqual([true, false])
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

describe('tapped twice', () => {
  let time = 0
  const touch = (type: string, x = 100, {on = element, ...more}: PointerEventInit & {on?: Element} = {}) => {
    const event = new PointerEvent(type, {bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: 0, ...more})
    Object.defineProperty(event, 'timeStamp', {value: time})
    return act(async () => void on.dispatchEvent(event))
  }
  const wait = (ms: number) => {
    time += ms
    vi.advanceTimersByTime(ms)
  }
  const tap = async ({x = 100, to = x, held = 50, after = 100, ...more}: {x?: number; to?: number; held?: number; after?: number; on?: Element} & PointerEventInit = {}) => {
    wait(after)
    await touch('pointerdown', x, more)
    if (to !== x) await touch('pointermove', to, more)
    wait(held)
    await touch('pointerup', to, more)
  }
  beforeEach(() => { time += 100_000 })

  it('does it with the second tap, and no other of those that follow', async () => {
    await tap()
    expect(onDoubleTap).not.toHaveBeenCalled()
    await tap({x: 110})
    expect(onDoubleTap).toHaveBeenCalledOnce()
    for (let i = 0; i < 4; i++) await tap()
    expect(onDoubleTap, 'fast tapping doesn’t take it back').toHaveBeenCalledOnce()
    const under = vi.fn()
    element.querySelector('a')!.addEventListener('pointerdown', under)
    await tap({on: element.querySelector('a')!})
    expect(under, 'nor does it hit what has come there').not.toHaveBeenCalled()
    await tap({on: element.querySelector('a')!, x: 200})
    expect(under).toHaveBeenCalledOnce()
    await tap({after: 1000})
    await tap()
    expect(onDoubleTap).toHaveBeenCalledTimes(2)
    expect(onHold).not.toHaveBeenCalled()
  })

  it('takes the third for one that goes on also if the browser says that it’s as early as the second', async () => {
    await tap()
    await tap()
    await tap({after: 0, held: 400})
    await tap({after: 0})
    expect(onDoubleTap).toHaveBeenCalledOnce()
  })

  it.each<[string, Parameters<typeof tap>[0], Parameters<typeof tap>[0]]>([
    ['too late', {}, {after: 400}], ['to the right of it', {}, {x: 150}], ['below it', {}, {clientY: 50}], ['if the first one moved', {to: 115}, {}], ['if the second one moved', {}, {to: 115}],
    ['if the second one was held', {}, {held: 450}], ['if the first one was held', {held: 450}, {}], ['with a mouse, which selects a word', {pointerType: 'mouse'}, {pointerType: 'mouse'}], ['with a pen', {pointerType: 'pen'}, {pointerType: 'pen'}],
    ['with a second finger', {}, {isPrimary: false}],
  ])('does nothing %s', async (_, first, second) => {
    await tap(first)
    await tap(second)
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it.each(['a', 'button', 'input', 'textarea', 'select', 'summary', 'label', 'audio', 'video', 'dialog s', '[data-own-taps] u'])('leaves %s its taps', async which => {
    const on = element.querySelector(which)!
    await tap({on})
    await tap({on})
    await tap()
    expect(onDoubleTap).not.toHaveBeenCalled()
    await tap({on: element.querySelector('b')!})
    expect(onDoubleTap).toHaveBeenCalledOnce()
  })

  it('begins anew after scrolling, and after a second finger', async () => {
    await tap()
    wait(50)
    await touch('pointerdown')
    await touch('pointercancel')
    await tap()
    expect(onDoubleTap).not.toHaveBeenCalled()
    wait(50)
    await touch('pointerdown')
    await touch('pointerdown', 120, {pointerId: 2, isPrimary: false})
    await touch('pointerup')
    await tap()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('isn’t a tap when the finger went away and came back, or was another one', async () => {
    await tap()
    wait(50)
    await touch('pointerdown')
    await touch('pointermove', 160)
    await touch('pointerup')
    expect(onDoubleTap).not.toHaveBeenCalled()
    await tap()
    wait(50)
    await touch('pointerdown')
    await touch('pointermove', 160, {pointerId: 3})
    await touch('pointerup', 100, {pointerId: 3})
    expect(onDoubleTap).not.toHaveBeenCalled()
    await touch('pointerup')
    expect(onDoubleTap).toHaveBeenCalledOnce()
  })

  it('takes nothing from holding it, also where the browser says that first', async () => {
    await tap()
    await touch('pointerdown')
    await touch('contextmenu')
    wait(30)
    await touch('pointerup')
    expect([onHold, onDoubleTap].map(({mock}) => mock.calls.length)).toEqual([1, 0])
    await touch('pointerdown')
    await touch('pointercancel')
    wait(1000)
    expect(onHold, 'scrolling isn’t holding').toHaveBeenCalledOnce()
  })

  it('takes nothing from holding it, with the second tap either', async () => {
    await tap()
    await touch('pointerdown')
    wait(450)
    expect(onHold).toHaveBeenCalledOnce()
    await touch('pointerup')
    expect(onDoubleTap).not.toHaveBeenCalled()
  })
})

describe('on a touchpad', () => {
  let time = 0
  /** Fingers that move to the right scroll to the left. */
  const wheel = (right: number, {down = 0, after = 16, on = element, ...rest}: {down?: number; after?: number; on?: Element; momentum?: boolean} & WheelEventInit = {}) => {
    time += after
    vi.advanceTimersByTime(after)
    const event = new WheelEvent('wheel', {bubbles: true, cancelable: true, deltaX: -right, deltaY: down, ...rest})
    // The keys too: the DOM of these tests leaves them out of a `WheelEvent`.
    for (const [name, value] of Object.entries({...rest, timeStamp: time})) Object.defineProperty(event, name, {value})
    on.dispatchEvent(event)
    return event
  }
  const rest = (ms = 300) => {
    time += ms
    vi.advanceTimersByTime(ms)
  }
  const row = () => element.closest('li')!
  const other = () => document.querySelectorAll('p')[1]!
  const FINGERS = [1, 7, 12, 24, 30, 28, 31]
  const RUNNING_OUT = [30, 28, 26, 24, 23, 21, 20, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1, 1]
  beforeEach(() => { time += 100_000 })

  it('waits until the fingers are lifted, and shows meanwhile that it’s ready', () => {
    wheel(40)
    expect(row().dataset.swipe).toBe('pulling')
    expect(parseFloat(row().style.getPropertyValue('--swipe'))).toBeGreaterThan(0)
    wheel(40)
    wheel(40)
    expect(row().dataset.swipe).toBe('ready')
    for (let i = 0; i < 20; i++) wheel(i % 3, {after: 200})
    expect(row().dataset.swipe).toBe('ready')
    expect(onSwipe).not.toHaveBeenCalled()
    rest()
    expect(onSwipe).toHaveBeenCalledOnce()
    expect(row().dataset.swipe).toBeUndefined()
  })

  it.each([['says', true], ['doesn’t say', false]])('swipes once, soon after the fingers are lifted, where the browser %s that', (_, says) => {
    const [touching, lifted] = says ? [{momentum: false}, {momentum: true}] : [{}, {}]
    for (let swipes = 1; swipes <= 2; swipes++) {
      for (const right of FINGERS) wheel(right, touching)
      expect(row().dataset.swipe).toBe('ready')
      expect(onSwipe).toHaveBeenCalledTimes(swipes - 1)
      const since = time
      for (const [i, right] of RUNNING_OUT.slice(0, swipes === 1 ? 20 : undefined).entries()) {
        expect(wheel(right, lifted).defaultPrevented, 'or the browser would go back').toBe(true)
        if (says || time - since > 115) expect(onSwipe, `${i}`).toHaveBeenCalledTimes(swipes)
      }
    }
    rest(1000)
    expect(onSwipe).toHaveBeenCalledTimes(2)
  })

  it('counts only what the fingers did, not how far it rolls on, where the browser says that', () => {
    for (const right of [10, 20, 30]) wheel(right, {momentum: false})
    for (const right of RUNNING_OUT) wheel(right, {momentum: true})
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('counts at most a little of how far it rolls on where the browser doesn’t', () => {
    for (const right of [2, 5, 8]) wheel(right)
    for (const right of RUNNING_OUT.slice(13)) wheel(right) // more than 100 in all
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('does what it showed also when the fingers slowed down before they were lifted', () => {
    for (const right of [10, 35, 45, 40, 35]) wheel(right)
    expect(row().dataset.swipe).toBe('ready')
    for (const right of [33, 31, 29, 28, 26, 25, 23]) wheel(right)
    expect(onSwipe).toHaveBeenCalledOnce()
  })

  it('doesn’t guess where the browser says it', () => {
    for (const right of [...FINGERS, ...RUNNING_OUT.slice(0, 20)]) wheel(right, {momentum: false})
    expect(onSwipe).not.toHaveBeenCalled()
    expect(row().dataset.swipe).toBe('ready')
  })

  it('notices the next swipe also when it gets faster only little by little', () => {
    for (const right of [...FINGERS, ...RUNNING_OUT.slice(0, 12)]) wheel(right)
    expect(onSwipe).toHaveBeenCalledOnce()
    for (const right of [5, 8, 12, 18, 27, 40, 50]) wheel(right)
    expect(row().dataset.swipe).toBe('ready')
  })

  it('doesn’t take a few steps in one for the next swipe', () => {
    for (const right of [...FINGERS, ...RUNNING_OUT.slice(0, 18)]) wheel(right)
    wheel(27, {after: 48})
    expect(row().dataset.swipe).toBeUndefined()
  })

  it('lets one scroll while it rolls on', () => {
    for (const right of FINGERS) wheel(right, {momentum: false})
    wheel(30, {momentum: true})
    expect(onSwipe).toHaveBeenCalledOnce()
    expect(wheel(0, {down: 30}).defaultPrevented).toBe(false)
  })

  it('is off once somebody presses something', async () => {
    for (let i = 0; i < 3; i++) wheel(40)
    await act(async () => void other().dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'mouse'})))
    expect(row().dataset.swipe).toBeUndefined()
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('leaves alone what keeps `wheel` to itself', () => {
    const inner = element.appendChild(document.createElement('b'))
    inner.addEventListener('wheel', event => event.stopPropagation())
    for (let i = 0; i < 3; i++) expect(wheel(40, {on: inner}).defaultPrevented).toBe(false)
    expect(row().dataset.swipe).toBeUndefined()
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('goes back when it stops too early, and begins anew', () => {
    wheel(80)
    rest()
    expect(row().dataset.swipe).toBeUndefined()
    wheel(80)
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('may begin slowly and a little slanted', () => {
    expect(wheel(2, {down: 2}).defaultPrevented).toBe(true)
    for (let i = 0; i < 4; i++) wheel(30, {after: 100})
    rest()
    expect(onSwipe).toHaveBeenCalledOnce()
  })

  it('belongs to the message it began on', () => {
    wheel(60)
    for (let i = 0; i < 3; i++) expect(wheel(60, {on: other()}).defaultPrevented).toBe(true)
    expect(row().dataset.swipe).toBe('ready')
    expect(document.querySelectorAll<HTMLElement>('li')[1]!.dataset.swipe).toBeUndefined()
  })

  it('is over when it turns out to be scrolling', () => {
    wheel(20)
    expect(wheel(5, {down: 100}).defaultPrevented).toBe(false)
    expect(row().dataset.swipe).toBeUndefined()
    wheel(200)
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('has to begin clearly to the side', () => {
    wheel(30, {down: 25})
    expect(row().dataset.swipe).toBeUndefined()
  })

  it('doesn’t take slow and steady fingers for the movement running out', () => {
    for (const right of [...FINGERS, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 3]) wheel(right)
    expect(row().dataset.swipe).toBe('ready')
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('takes more than one notch of a wheel that tilts', () => {
    wheel(120)
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('still keeps the browser from going back when what it began on is gone', () => {
    const inner = element.appendChild(document.createElement('b'))
    wheel(40, {on: inner})
    inner.remove()
    expect(wheel(5, {down: 4}).defaultPrevented).toBe(true)
    wheel(70)
    rest()
    expect(onSwipe).toHaveBeenCalledOnce()
  })

  it('can be taken back, however far it went', () => {
    for (let i = 0; i < 10; i++) wheel(90)
    expect(row().dataset.swipe).toBe('ready')
    wheel(-70)
    expect(row().dataset.swipe).toBe('pulling')
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('does nothing any more once the message can’t be swiped', async () => {
    wheel(60)
    wheel(60)
    await act(async () => root.render(<><Row canSwipe={false} /><Row /></>))
    expect(row().dataset.swipe).toBeUndefined()
    rest()
    expect(wheel(60).defaultPrevented).toBe(false)
    expect(row().dataset.swipe).toBeUndefined()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('leaves scrolling alone, also when it turns sideways or comes to another message', () => {
    expect(wheel(5, {down: 40}).defaultPrevented).toBe(false)
    for (let i = 0; i < 2; i++) expect(wheel(300).defaultPrevented).toBe(false)
    for (let i = 0; i < 2; i++) wheel(300, {on: other()})
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it.each([['to the left', -300, {}], ['pinching', 300, {ctrlKey: true}], ['a wheel with Shift', 300, {shiftKey: true}], ['a wheel that counts lines', 300, {deltaMode: 1}]])('is not %s', (_, right, how) => {
    for (let i = 0; i < 3; i++) wheel(right, how)
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it.each(['pre', 'dialog'])('leaves a %s in it alone', tag => {
    for (let i = 0; i < 3; i++) expect(wheel(300, {on: row().querySelector(tag)!}).defaultPrevented).toBe(false)
    rest()
    expect(onSwipe).not.toHaveBeenCalled()
  })
})

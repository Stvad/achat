import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {useHold, useSwipe} from './gestures'

const [onHold, onSwipe] = [vi.fn(), vi.fn()]
const Row = () => <div {...useSwipe(onSwipe)}><p {...useHold(onHold)} /></div>
let element: HTMLElement
const pointer = (type: string, pointerId: number, clientX: number) =>
  act(async () => void element.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: 'touch', isPrimary: true, pointerId, clientX})))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.clearAllMocks()
  const container = document.body.appendChild(document.createElement('div'))
  await act(async () => createRoot(container).render(<Row />))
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

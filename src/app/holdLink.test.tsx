import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {useHoldLink} from './holdLink'

const Row = ({onHold}: {onHold: (() => void) | null}) => <a href="#/x" {...useHoldLink(onHold)}>x</a>

it('doesn’t follow the link after a long press, but does after a tap', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const onHold = vi.fn()
  /** Whether the link was followed. */
  const press = async (ms: number) => {
    const link = page.querySelector('a')!
    const click = new MouseEvent('click', {bubbles: true, cancelable: true})
    await act(async () => {
      link.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch'}))
      await vi.advanceTimersByTimeAsync(ms)
      link.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, pointerType: 'touch'}))
      link.dispatchEvent(click)
    })
    return !click.defaultPrevented
  }
  await act(async () => root.render(<Row onHold={onHold} />))
  expect(await press(80)).toBe(true)
  expect(onHold).not.toHaveBeenCalled()
  expect(await press(600)).toBe(false)
  expect(onHold).toHaveBeenCalledOnce()
  await act(async () => root.render(<Row onHold={null} />))
  expect(await press(600)).toBe(true)
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {Waveform} from './Waveform'

let box: HTMLElement
let unmount: () => Promise<void>
const onSeek = vi.fn()
const [onDown, onCancel] = [vi.fn(), vi.fn()]
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onSeek.mockClear()
  onDown.mockClear()
  onCancel.mockClear()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(<div onPointerDown={onDown} onPointerCancel={onCancel}><Waveform levels={[1]} position={0} duration={100} onSeek={onSeek} /></div>))
  box = host.querySelector('.waveform')!
  box.getBoundingClientRect = () => ({left: 0, width: 100}) as DOMRect
  box.setPointerCapture = () => {}
  unmount = async () => {
    await act(async () => root.unmount())
    host.remove()
  }
})
afterEach(async () => {
  await unmount()
  vi.unstubAllGlobals()
})
const pointer = (type: string, clientX: number, buttons = 1) =>
  box.dispatchEvent(new PointerEvent(type, {clientX, buttons, button: 0, isPrimary: true, bubbles: true}))

it('goes to where a quick finger left, although nothing was rendered in between', async () => {
  await act(async () => {
    pointer('pointerdown', 10)
    pointer('pointermove', 40)
    pointer('pointermove', 80)
    pointer('pointerup', 90, 0)
  })
  expect(onSeek.mock.calls).toEqual([[90]])
})

it('forgets a mouse that let go somewhere else', async () => {
  await act(async () => pointer('pointerdown', 10))
  await act(async () => pointer('pointermove', 60, 0))
  await act(async () => pointer('pointerup', 60, 0))
  expect(onSeek).not.toHaveBeenCalled()
})

it('lets the message have a still press, and takes it back once dragged', async () => {
  await act(async () => pointer('pointerdown', 10))
  await act(async () => pointer('pointermove', 13))
  expect([onDown.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 0])
  await act(async () => pointer('pointermove', 17))
  await act(async () => pointer('pointermove', 30))
  expect(onCancel).toHaveBeenCalledOnce()
  await act(async () => pointer('pointerup', 40, 0))
  expect(onSeek.mock.calls).toEqual([[40]])
})

it('keeps quick taps, so that finding the place reacts to nothing', () => {
  expect(box.matches('[data-own-taps]')).toBe(true)
})

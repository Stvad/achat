import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {afterTaps, useStill} from './still'

const List = ({rooms}: {rooms: string}) => <p>{useStill(rooms)}</p>

let root: Root
const show = (rooms: string) => act(async () => root.render(<List rooms={rooms} />))
const shown = () => document.querySelector('p')!.textContent
const happen = (type: string) => act(async () => void document.querySelector('p')!.dispatchEvent(new Event(type, {bubbles: true})))

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await show('before')
})
afterEach(async () => {
  await act(async () => { await vi.runAllTimersAsync(); root.unmount() })
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows what’s new at once when nobody is tapping', async () => {
  await show('after')
  expect(shown()).toBe('after')
})

it('stays as it is until the tap has arrived', async () => {
  await happen('pointerdown')
  await show('after')
  expect(shown()).toBe('before')
  await happen('pointerup')
  expect(shown()).toBe('before') // the browser only now decides what was tapped
  await happen('click')
  expect(shown()).toBe('before') // nor has it acted on it yet
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(shown()).toBe('after')
})

it('notices a press that something keeps to itself', async () => {
  document.querySelector('p')!.addEventListener('pointerdown', event => event.stopPropagation())
  await happen('pointerdown')
  await show('after')
  expect(shown()).toBe('before')
})

it('goes on at once when it becomes a scroll', async () => {
  await happen('pointerdown')
  await show('after')
  await happen('pointercancel')
  expect(shown()).toBe('after')
})

it('goes on by itself when no click comes', async () => {
  await happen('pointerdown')
  await happen('pointerup')
  await show('after')
  await act(() => vi.advanceTimersByTimeAsync(400))
  expect(shown()).toBe('after')
})

it('goes on by itself when nobody lets go', async () => {
  await happen('pointerdown')
  await show('after')
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(shown()).toBe('before')
  await act(() => vi.advanceTimersByTimeAsync(600))
  expect(shown()).toBe('after')
})

it('starts again with every press', async () => {
  await happen('pointerdown')
  await act(() => vi.advanceTimersByTimeAsync(900))
  await happen('pointerdown')
  await show('after')
  await act(() => vi.advanceTimersByTimeAsync(900))
  expect(shown()).toBe('before')
})

it('isn’t started by a click without a press, as from a keyboard', async () => {
  await happen('click')
  await show('after')
  expect(shown()).toBe('after')
})

it('gives up on something only after so long without a tap, however many there are', async () => {
  const [giveUp, never] = [vi.fn(), vi.fn()]
  afterTaps(() => 500, giveUp)
  afterTaps(() => 500, never)()
  await act(() => vi.advanceTimersByTimeAsync(400))
  for (let i = 0; i < 3; i++) {
    await happen('pointerdown')
    await act(() => vi.advanceTimersByTimeAsync(900))
    await happen('pointerup')
    await act(() => vi.advanceTimersByTimeAsync(200))
  }
  await happen('pointercancel')
  await act(() => vi.advanceTimersByTimeAsync(499))
  expect(giveUp).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(giveUp).toHaveBeenCalledOnce()
  await happen('pointerdown')
  await happen('pointercancel')
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(giveUp).toHaveBeenCalledOnce()
  expect(never).not.toHaveBeenCalled()
})

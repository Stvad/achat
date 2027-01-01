import {afterEach, beforeEach, expect, it, vi} from 'vitest'

let state: DocumentVisibilityState
let there: typeof import('./attendance')
beforeEach(async () => {
  vi.useFakeTimers()
  state = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
  // Each test has one that has just started.
  vi.resetModules()
  there = await import('./attendance')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const drawn = () => vi.advanceTimersByTime(50)
const become = (to: typeof state) => {
  state = to
  document.dispatchEvent(new Event('visibilitychange'))
}
const moveTo = (x: number) => void dispatchEvent(new PointerEvent('pointermove', {screenX: x, screenY: 5}))

it('has somebody there once achat has drawn something, until they’ve done nothing for a while', () => {
  expect(there.isSomebodyThere(), 'nothing is on the screen yet').toBe(false)
  drawn()
  expect(there.isSomebodyThere()).toBe(true)
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  vi.advanceTimersByTime(there.THERE_MS)
  expect(told.mock.results).toEqual([{type: 'return', value: false}])
})

it.each(['pointerdown', 'wheel', 'keydown', 'input', 'click'])('goes on from each %s', type => {
  drawn()
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  vi.advanceTimersByTime(there.THERE_MS - 1000)
  dispatchEvent(new Event(type))
  vi.advanceTimersByTime(there.THERE_MS - 1)
  expect([there.isSomebodyThere(), told.mock.calls.length]).toEqual([true, 0])
  vi.advanceTimersByTime(1)
  dispatchEvent(new Event(type))
  expect(told.mock.results.map(({value}) => value as boolean)).toEqual([false, true])
})

it('goes by a mouse that moves, and not by one under which something moved', () => {
  drawn()
  moveTo(1)
  vi.advanceTimersByTime(there.THERE_MS)
  moveTo(1)
  expect(there.isSomebodyThere()).toBe(false)
  moveTo(2)
  expect(there.isSomebodyThere()).toBe(true)
})

it('has nobody there while it’s hidden, nor when the browser only calls it visible afterwards', () => {
  drawn()
  become('hidden')
  expect(there.isSomebodyThere()).toBe(false)
  vi.stubGlobal('requestAnimationFrame', () => 0) // it never came up, so nothing is drawn
  become('visible')
  dispatchEvent(new Event('focus'))
  vi.advanceTimersByTime(1000)
  expect(there.isSomebodyThere()).toBe(false)
  vi.unstubAllGlobals()
})

it('tells at once that it’s hidden, and what’s drawn then counts for nothing later', () => {
  drawn()
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  become('hidden')
  expect(told.mock.results).toEqual([{type: 'return', value: false}])
  dispatchEvent(new Event('focus'))
  drawn() // browsers do that now and then
  vi.stubGlobal('requestAnimationFrame', () => 0)
  become('visible')
  expect(there.isSomebodyThere()).toBe(false)
  vi.unstubAllGlobals()
})

it('hears also of what something on the page keeps for itself', () => {
  drawn()
  vi.advanceTimersByTime(there.THERE_MS)
  const button = document.body.appendChild(document.createElement('button'))
  button.addEventListener('pointerdown', event => event.stopPropagation())
  button.dispatchEvent(new Event('pointerdown', {bubbles: true}))
  expect(there.isSomebodyThere()).toBe(true)
  button.remove()
})

it('has somebody there who comes back to it, or turns to its window', () => {
  drawn()
  become('hidden')
  become('visible')
  drawn()
  expect(there.isSomebodyThere()).toBe(true)
  vi.advanceTimersByTime(there.THERE_MS)
  dispatchEvent(new Event('focus'))
  drawn()
  expect(there.isSomebodyThere()).toBe(true)
})

it('takes nobody for there for hours because the clock was set back', () => {
  drawn()
  vi.setSystemTime(Date.now() - 3_600_000)
  expect(there.isSomebodyThere()).toBe(false)
})

import {afterEach, beforeEach, expect, it, vi} from 'vitest'

let state: DocumentVisibilityState
let hasFocus: boolean
let there: typeof import('./attendance')
beforeEach(async () => {
  vi.useFakeTimers()
  state = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
  hasFocus = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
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
const turnAway = () => {
  hasFocus = false
  dispatchEvent(new Event('blur'))
}
const turnBack = () => {
  hasFocus = true
  dispatchEvent(new Event('focus'))
  drawn()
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

it('has nobody there as soon as another window has the focus, until they turn back', () => {
  drawn()
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  turnAway()
  turnBack()
  expect(told.mock.results.map(({value}) => value as boolean)).toEqual([false, true])
})

it.each(['wheel', 'input', 'click'])('isn’t brought back by a mouse over it or a %s while another window has the focus', type => {
  drawn()
  moveTo(1)
  turnAway()
  moveTo(2)
  dispatchEvent(new Event(type))
  there.noteOnceDrawn()
  drawn()
  expect(there.isSomebodyThere()).toBe(false)
})

it('still has somebody there when the focus goes into a frame on the page, and nobody once it goes on to another window, which no event says', () => {
  drawn()
  dispatchEvent(new Event('blur'))
  expect(there.isSomebodyThere()).toBe(true)
  hasFocus = false
  expect(there.isSomebodyThere()).toBe(false)
})

it.each([['', false, 0.5], [', also while something goes on', true, 1.5]])('tells that somebody is back who left from a frame on the page%s', (_, isFollowing, times) => {
  drawn()
  there.createStay()(isFollowing)
  hasFocus = false
  expect(there.isSomebodyThere(), 'asked because something came').toBe(false)
  vi.advanceTimersByTime(there.THERE_MS * times)
  hasFocus = true
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  moveTo(1)
  moveTo(2)
  expect(told.mock.results).toEqual([{type: 'return', value: true}])
})

it('takes the focus for there when its event comes, also if the browser says so only later', () => {
  drawn()
  turnAway()
  dispatchEvent(new Event('focus'))
  drawn()
  expect(there.isSomebodyThere()).toBe(true)
})

it('goes by what’s done there as long as the browser hasn’t said that achat has the focus', () => {
  hasFocus = false
  drawn()
  expect(there.isSomebodyThere()).toBe(true)
  vi.advanceTimersByTime(there.THERE_MS)
  dispatchEvent(new Event('wheel'))
  expect(there.isSomebodyThere()).toBe(true)
})

it.each(['pointerdown', 'keydown'])('takes a %s for the focus, also if the browser doesn’t say that it’s back', type => {
  drawn()
  turnAway()
  dispatchEvent(new Event(type))
  expect(there.isSomebodyThere()).toBe(true)
  turnBack()
  turnAway()
  expect(there.isSomebodyThere(), 'and goes by the focus again once it’s told').toBe(false)
})

it('has somebody there for as long as something goes on that they follow, and a while longer', () => {
  drawn()
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  const stay = there.createStay()
  stay(true)
  stay(true)
  vi.advanceTimersByTime(3.5 * there.THERE_MS)
  stay(false)
  vi.advanceTimersByTime(there.THERE_MS - 1)
  expect([there.isSomebodyThere(), told.mock.calls.length]).toEqual([true, 0])
  vi.advanceTimersByTime(1)
  expect(told.mock.results).toEqual([{type: 'return', value: false}])
})

it('tells when something that begins brings somebody back', () => {
  drawn()
  vi.advanceTimersByTime(there.THERE_MS)
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  there.createStay()(true)
  expect(told.mock.results).toEqual([{type: 'return', value: true}])
})

it('goes by two such things until both are over', () => {
  drawn()
  const [one, other] = [there.createStay(), there.createStay()]
  one(true)
  other(true)
  one(false)
  vi.advanceTimersByTime(2 * there.THERE_MS)
  expect(there.isSomebodyThere()).toBe(true)
  other(false)
  vi.advanceTimersByTime(there.THERE_MS)
  expect(there.isSomebodyThere()).toBe(false)
})

it.each([['it’s hidden', () => become('hidden')], ['another window has the focus', turnAway]])('has nobody there while %s, though something goes on, starts or ends', (_, leave) => {
  drawn()
  const [one, other] = [there.createStay(), there.createStay()]
  one(true)
  leave()
  expect(there.isSomebodyThere()).toBe(false)
  other(true)
  one(false)
  vi.advanceTimersByTime(2 * there.THERE_MS)
  expect(there.isSomebodyThere()).toBe(false)
  become('visible')
  turnBack()
  vi.advanceTimersByTime(2 * there.THERE_MS)
  expect(there.isSomebodyThere(), 'once they’re back, it counts again').toBe(true)
})

it('tells that somebody is back also if the mouse was over it meanwhile, and only once it’s drawn', () => {
  drawn()
  moveTo(1)
  turnAway()
  moveTo(2)
  const told = vi.fn(() => there.isSomebodyThere())
  there.watchAttendance(told)
  hasFocus = true
  dispatchEvent(new Event('focus'))
  expect(there.isSomebodyThere()).toBe(false)
  drawn()
  expect(told.mock.results).toEqual([{type: 'return', value: true}])
})

it('believes that the focus is gone, also if it came and went before anything was drawn', () => {
  hasFocus = false
  drawn()
  hasFocus = true
  dispatchEvent(new Event('focus'))
  turnAway()
  drawn()
  expect(there.isSomebodyThere()).toBe(false)
})

it.each([['goes on', () => {}], ['has ended meanwhile', (stay: (isOn: boolean) => void) => stay(false)]])('has nobody there after it was hidden until something is drawn, also if what they followed %s', (_, meanwhile) => {
  drawn()
  const stay = there.createStay()
  stay(true)
  become('hidden')
  meanwhile(stay)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  become('visible')
  expect(there.isSomebodyThere()).toBe(false)
  vi.unstubAllGlobals()
})

it('looks only now and then whether what they follow is over', () => {
  drawn()
  there.createStay()(true)
  const looks = vi.spyOn(globalThis, 'setTimeout')
  vi.advanceTimersByTime(4 * there.THERE_MS)
  expect(looks.mock.calls.length).toBeLessThan(6)
})

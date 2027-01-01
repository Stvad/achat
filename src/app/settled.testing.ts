import {act} from 'react'
import {vi} from 'vitest'
import {SECOND_TAP_MS} from './settled'

/** Time that passes only when told, for taps as well. Undo with `vi.useRealTimers` and `vi.restoreAllMocks`. */
export const startTapping = () => {
  let now = 1000
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  return {
    pass: (ms: number) => act(async () => {
      now += ms
      await vi.advanceTimersByTimeAsync(ms)
    }),
    /** `touched` is for one that the page gets to only later. Says whether the browser would go on with it. */
    tap: async (what: Element | undefined, touched = now) => {
      if (!what) throw new Error('There’s nothing to tap.')
      const click = Object.defineProperty(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}), 'timeStamp', {value: touched})
      let goesOn = true
      await act(async () => { goesOn = what.dispatchEvent(click) })
      return goesOn
    },
    now: () => now,
  }
}

let now = 0
/** For before each test that presses twice: the clock goes on only when told. On the real one, a busy computer can take longer from
 *  one press to the next than a double tap does. Undo with `vi.restoreAllMocks`. */
export const stopClock = () => {
  now += SECOND_TAP_MS // since the last press, in the test before
  vi.spyOn(performance, 'now').mockImplementation(() => now)
}
/** Without it, two presses are at the same time, and some places take that for a single one. */
export const passTime = (ms: number) => { now += ms }
/** As long as it can be between the two halves of a double tap. */
export const HALF_TO_HALF_MS = SECOND_TAP_MS - 1

/** A press at one point, at a time of its own. */
export const pressAt = (type: string, timeStamp: number, {clientX = 50, detail = 1} = {}) =>
  Object.defineProperty(new PointerEvent(type, {bubbles: true, cancelable: true, clientX, clientY: 50, detail}), 'timeStamp', {value: timeStamp})

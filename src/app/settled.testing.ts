import {act} from 'react'
import {vi} from 'vitest'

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
      const click = Object.defineProperty(new MouseEvent('click', {bubbles: true, cancelable: true}), 'timeStamp', {value: touched})
      let goesOn = true
      await act(async () => { goesOn = what.dispatchEvent(click) })
      return goesOn
    },
    now: () => now,
  }
}

import {useLayoutEffect, useRef, useSyncExternalStore} from 'react'

/** After this it isn't a quick tap any more, or the browser never said that it ended. */
const PRESS_MS = 1000
/** How long a click may take to follow the finger that lifted. */
const CLICK_MS = 300

let tapping = false
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const set = (next: boolean, forMs?: number) => {
  clearTimeout(timer)
  if (next) timer = setTimeout(() => set(false), forMs)
  if (tapping === next) return
  tapping = next
  listeners.forEach(listener => listener())
}
// On the window and in capture, so nothing on the way can keep these from arriving.
// The other buttons of a mouse make no click, and one of them goes back to another screen.
window.addEventListener('pointerdown', ({button}) => { if (!(button > 0)) set(true, PRESS_MS) }, true)
addEventListener('pointerup', () => { if (tapping) set(true, CLICK_MS) }, true)
addEventListener('pointercancel', () => set(false), true)
// Only after the click has done its work, which it does to what is there now.
addEventListener('click', () => { if (tapping) set(true, 0) }, true)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The newest value, except that during a tap it stays what it was. For what decides where things to
 *  tap are: if they move between the finger's touch and its lift, browsers drop the tap or give it to
 *  what's there now. `before` is what to show for something that itself appears during a tap. */
export const useStill = <T,>(value: T, before = value): T => {
  const shown = useRef(before)
  const still = useSyncExternalStore(subscribe, () => (tapping ? shown.current : value))
  useLayoutEffect(() => { shown.current = still })
  return still
}

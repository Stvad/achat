import {useSyncExternalStore} from 'react'

// Whether somebody is in front of achat. That a page is visible doesn't say so: a computer can be left alone with a conversation open, and
// Chrome on Android calls a window visible also if it never came up (`taps.ts`). What comes then is new, and has to be announced.

/** So long somebody counts as being there after they last did something. Who only reads along for longer finds what came as new. */
export const THERE_MS = 2 * 60_000
/** What a person does. Dictating is only `input`. */
export const TOUCHES = ['pointerdown', 'wheel', 'keydown', 'input'] as const

let lastAt = -Infinity
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

export const isSomebodyThere = (): boolean => {
  const ago = Date.now() - lastAt
  return document.visibilityState === 'visible' && ago >= 0 && ago < THERE_MS // the clock can be set back
}
const lookWhenOver = () => {
  clearTimeout(timer)
  timer = setTimeout(() => (isSomebodyThere() ? lookWhenOver() : tell()), lastAt + THERE_MS - Date.now())
}
const noteThere = () => {
  if (document.visibilityState !== 'visible') return // browsers draw in the background, too, now and then
  const wasThere = isSomebodyThere()
  lastAt = Date.now()
  if (wasThere) return // a mouse says this very often, and the timer looks again by itself
  lookWhenOver()
  tell()
}

/** `then` only once something was drawn: the second frame comes after the first is on the screen. */
export const onceDrawn = (then: () => void) => requestAnimationFrame(() => requestAnimationFrame(then))
/** For what brings somebody to achat, such as a tap on a notification. */
export const noteOnceDrawn = () => onceDrawn(noteThere)

let mouse: {screenX: number; screenY: number} | null = null
/** Browsers also tell of a mouse that lies still, when something moves under it, such as by a new message. */
const onMove = ({screenX, screenY}: PointerEvent) => {
  const hasMoved = mouse !== null && (mouse.screenX !== screenX || mouse.screenY !== screenY)
  mouse = {screenX, screenY}
  if (hasMoved) noteThere()
}

const quietly = {capture: true, passive: true}
for (const type of [...TOUCHES, 'click']) addEventListener(type, noteThere, quietly) // a screen reader can have only the click
addEventListener('pointermove', onMove, quietly)
addEventListener('focus', noteOnceDrawn) // only the window's own, which doesn't come from what's in it
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') return noteOnceDrawn()
  lastAt = -Infinity
  tell()
})
noteOnceDrawn()

/** Tells when somebody comes or goes. */
export const watchAttendance = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useSomebodyThere = () => useSyncExternalStore(watchAttendance, isSomebodyThere)

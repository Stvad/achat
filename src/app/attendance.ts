import {useEffect, useState, useSyncExternalStore} from 'react'

// Whether somebody is in front of achat. That a page is visible doesn't say so: a computer can be left alone with a conversation open, and
// Chrome on Android calls a window visible also if it never came up (`taps.ts`). What comes then is new, and has to be announced.

/** So long somebody counts as being there after they last did something. Who only reads along for longer finds what came as new. */
export const THERE_MS = 30_000
/** What a person does. Dictating is only `input`. */
export const TOUCHES = ['pointerdown', 'wheel', 'keydown', 'input'] as const

/** -Infinity once they left. */
let lastAt = -Infinity
/** What goes on that somebody follows without touching anything (`createStay`). */
const stays = new Set<symbol>()
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

/** Whether the browser has said that achat has the focus, so that it also counts when it says the opposite. A page can start without that. */
let isFocusTold = false
/** Asked each time, because no event says that the focus went to another window from a frame on the page. */
const isElsewhere = () => {
  const hasFocus = document.hasFocus()
  isFocusTold ||= hasFocus
  const hasLeft = isFocusTold && !hasFocus
  if (hasLeft) lastAt = -Infinity // or nobody would be told when they're back
  return hasLeft
}

export const isSomebodyThere = (): boolean => {
  if (document.visibilityState !== 'visible' || isElsewhere()) return false
  const ago = Date.now() - lastAt
  return stays.size > 0 ? lastAt > -Infinity : ago >= 0 && ago < THERE_MS // the clock can be set back
}
const lookWhenOver = () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (!isSomebodyThere()) return tell()
    if (stays.size > 0) lastAt = Date.now()
    lookWhenOver()
  }, lastAt + THERE_MS - Date.now())
}
const noteThere = () => {
  // Browsers draw in the background, too, now and then, and tell of a mouse over a window that isn't in front.
  if (document.visibilityState !== 'visible' || isElsewhere()) return
  const wasThere = isSomebodyThere()
  lastAt = Date.now()
  if (wasThere) return // a mouse says this very often, and the timer looks again by itself
  lookWhenOver()
  tell()
}

const noteGone = () => {
  lastAt = -Infinity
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
/** For what proves the focus. If the browser doesn't say so, its word doesn't count until it does. */
const noteFocus = () => { isFocusTold = false }
for (const type of ['pointerdown', 'keydown']) addEventListener(type, noteFocus, quietly)
for (const type of [...TOUCHES, 'click']) addEventListener(type, noteThere, quietly) // a screen reader can have only the click
addEventListener('pointermove', onMove, quietly)
// Only the window's own, which doesn't come from what's in it.
addEventListener('focus', () => {
  noteFocus()
  noteOnceDrawn()
})
addEventListener('blur', () => {
  if (document.hasFocus()) return // it went into a frame on the page
  isFocusTold = true
  noteGone()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') return noteOnceDrawn()
  noteGone()
})
noteOnceDrawn()

/** For what somebody follows without touching anything, such as a video: says whether it goes on. Then they don't go by themselves, only by
 *  leaving achat. Not for what's only heard: whoever listens needn't look. */
export const createStay = () => {
  const stay = Symbol()
  return (isOn: boolean) => {
    if (isOn === stays.has(stay)) return
    if (isOn) {
      noteThere() // first, or they'd seem to have been there all along, and nobody would be told
      stays.add(stay)
      return
    }
    const wasThere = isSomebodyThere()
    stays.delete(stay)
    if (wasThere) lastAt = Date.now()
  }
}
/** The same for a component, as long as it's there. */
export const useStay = (isOn: boolean) => {
  const [stay] = useState(createStay)
  useEffect(() => {
    stay(isOn)
    return () => stay(false)
  }, [stay, isOn])
}

/** Tells when somebody comes or goes. */
export const watchAttendance = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useSomebodyThere = () => useSyncExternalStore(watchAttendance, isSomebodyThere)

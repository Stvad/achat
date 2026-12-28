import {useEffect, useEffectEvent, useRef, useState, type PointerEvent} from 'react'
import {SECOND_TAP_MS} from './settled'

const HOLD_MS = 450
const MOVED_PX = 10

/** Things that have a use of their own for being pressed, unless they give it up with `data-hold`. */
const CONTROLS = ':is(a, button, input, audio, video):not([data-hold])'
const isForControl = ({target, currentTarget}: {target: EventTarget; currentTarget: EventTarget}) => {
  const control = (target as Element).closest(CONTROLS)
  return !!control && control !== currentTarget
}

/** Props for an element that opens something when held, or right-clicked with a mouse. iPhones
 *  send no `contextmenu` for a long press, hence the timer. With null, the browser's own menu
 *  opens as usual. */
export const useHold = (onHold: (() => void) | null) => {
  const press = useRef<{pointerId: number; timer: ReturnType<typeof setTimeout>; x: number; y: number} | null>(null)
  const held = useRef(false)
  const cancel = () => {
    clearTimeout(press.current?.timer)
    press.current = null
  }
  useEffect(() => cancel, [])
  if (!onHold) return {}
  const hold = () => {
    held.current = true
    onHold()
  }
  return {
    onPointerDown: (event: PointerEvent) => {
      cancel()
      held.current = false
      if (event.pointerType === 'mouse' || isForControl(event)) return
      press.current = {pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: setTimeout(hold, HOLD_MS)}
    },
    onPointerMove: ({pointerId, clientX, clientY}: PointerEvent) => {
      // A mouse seems to move when the page scrolls under it.
      if (press.current?.pointerId === pointerId && Math.hypot(clientX - press.current.x, clientY - press.current.y) > MOVED_PX) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    /** Letting go after holding a link or a button must not also use it. */
    onClickCapture: (event: {preventDefault(): void; stopPropagation(): void}) => {
      if (!held.current) return
      held.current = false
      event.preventDefault()
      event.stopPropagation()
    },
    onContextMenu: (event: {preventDefault(): void; target: EventTarget; currentTarget: EventTarget}) => {
      // The browser's own menu is more use there, or on selected text.
      if (isForControl(event) || getSelection()?.toString()) return
      event.preventDefault()
      onHold()
    },
  }
}

const SWIPE_PX = 56
/** An iPhone goes back when a swipe starts at the edge of the screen. */
const SCREEN_EDGE_PX = 24
/** These move sideways themselves, or lie over what's swiped. Anything else that does can stop `pointerdown` and `wheel` from bubbling. */
const OWN_GESTURES = 'input, textarea, pre, table, audio, video, dialog'
/** Farther than with a finger: a touchpad speeds up, and there the swipe counts at once, without letting go. */
const TOUCHPAD_PX = 100
/** Nothing says when fingers leave a touchpad. After this long without a `wheel`, the next one begins something new. */
const QUIET_MS = 150

/** How far a swipe to the right has pulled something: with the finger at first, then less and less. */
export const pull = (dragged: number): number => {
  const distance = Math.max(0, dragged)
  return distance <= SWIPE_PX ? distance : SWIPE_PX + 24 * (1 - Math.exp((SWIPE_PX - distance) / 40))
}

const isSideways = (right: number, down: number) => right >= Math.abs(down) * 1.5

/** What two fingers on a touchpad are doing. One for the whole page, because it belongs to what it began `on`:
 *  while a conversation scrolls, other messages come to be under the mouse. */
let wheeling = {on: [] as readonly EventTarget[], last: -Infinity, right: 0, down: 0, is: 'new' as 'new' | 'swiping' | 'far' | 'over'}
// `deltaMode` is read first, or Firefox says that the wheel of a mouse counts pixels too.
addEventListener('wheel', event => {
  const {deltaMode, deltaX, deltaY, ctrlKey, shiftKey, target, timeStamp} = event as WheelEvent
  if (timeStamp - wheeling.last > QUIET_MS) {
    const isFree = target instanceof Element && !target.closest(OWN_GESTURES)
    wheeling = {on: isFree ? event.composedPath() : [], last: timeStamp, right: 0, down: 0, is: 'new'}
  }
  wheeling.last = timeStamp
  wheeling.right -= deltaX
  wheeling.down += deltaY
  const {right, down, is} = wheeling
  // Pinching comes with Ctrl, and Shift turns the wheel of a mouse sideways.
  if (ctrlKey || shiftKey || deltaMode !== WheelEvent.DOM_DELTA_PIXEL) wheeling.is = 'over'
  else if (is === 'new' && Math.hypot(right, down) > MOVED_PX) wheeling.is = isSideways(right, down) ? 'swiping' : 'over'
  // It was the beginning of scrolling after all.
  else if (is === 'swiping' && Math.abs(down) > Math.max(MOVED_PX, Math.abs(right))) wheeling.is = 'over'
  // Not with the first event: a mouse whose wheel tilts sends this much at once.
  else if (is === 'swiping' && right >= TOUCHPAD_PX) wheeling.is = 'far'
}, {capture: true, passive: true})

/** The same swipe with two fingers on a touchpad. */
const useTouchpadSwipe = (onSwipe: (() => void) | null) => {
  const ref = useRef<HTMLLIElement>(null)
  const swiped = useEffectEvent(() => onSwipe?.())
  const canSwipe = !!onSwipe
  useEffect(() => {
    const element = ref.current
    if (!element || !canSwipe) return
    let quiet: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      clearTimeout(quiet)
      showSwipe(element, null)
    }
    const onWheel = (event: WheelEvent) => {
      const {on, is, right} = wheeling
      if (!on.includes(element)) return
      // Or Safari may go back a page. It has to be the first one already, which can be a little slanted, and what still rolls on afterwards.
      const mayBeginSwipe = is === 'new' && -event.deltaX > 0 && -event.deltaX >= Math.abs(event.deltaY)
      if (is === 'swiping' || mayBeginSwipe || isSideways(-event.deltaX, event.deltaY)) event.preventDefault()
      if (is === 'far') {
        wheeling.is = 'over'
        swiped()
      }
      if (is !== 'swiping') return end()
      showSwipe(element, 'pulling', right * SWIPE_PX / TOUCHPAD_PX)
      clearTimeout(quiet)
      quiet = setTimeout(end, QUIET_MS)
    }
    // Not through React, whose wheel listeners can't keep the page from going back.
    element.addEventListener('wheel', onWheel, {passive: false})
    return () => {
      element.removeEventListener('wheel', onWheel)
      end()
    }
  }, [canSwipe])
  return ref
}

const showSwipe = (element: HTMLElement, state: 'pulling' | 'ready' | null, dragged = 0) => {
  if (!state) {
    element.style.removeProperty('--swipe')
    delete element.dataset.swipe
    return
  }
  element.dataset.swipe = state
  element.style.setProperty('--swipe', `${pull(dragged)}px`)
}

/** Props for an element that does something when a finger swipes it to the right, or two on a touchpad. Its style
 *  follows through `--swipe`, in pixels, and `data-swipe`, which is `ready` once letting go will do it. */
export const useSwipe = (onSwipe: (() => void) | null) => {
  const ref = useTouchpadSwipe(onSwipe)
  const start = useRef<{pointerId: number; x: number; y: number; swiping: boolean} | null>(null)
  const end = (element: HTMLElement) => {
    start.current = null
    showSwipe(element, null)
  }
  return {
    ref,
    onPointerDown: ({pointerId, pointerType, clientX: x, clientY: y, target, currentTarget, isPrimary}: PointerEvent<HTMLElement>) => {
      end(currentTarget) // A second finger ends the swipe of the first.
      const mine = onSwipe && isPrimary && pointerType !== 'mouse' && x > SCREEN_EDGE_PX && !(target as Element).closest(OWN_GESTURES)
      if (mine) start.current = {pointerId, x, y, swiping: false}
    },
    onPointerMove: ({pointerId, clientX, clientY, currentTarget}: PointerEvent<HTMLElement>) => {
      const from = start.current
      if (from?.pointerId !== pointerId) return
      const [right, down] = [clientX - from.x, clientY - from.y]
      if (!from.swiping) {
        if (Math.hypot(right, down) <= MOVED_PX) return
        if (!isSideways(right, down)) return end(currentTarget)
        from.swiping = true
      }
      const ready = right >= SWIPE_PX
      if (ready && currentTarget.dataset.swipe !== 'ready') navigator.vibrate?.(10)
      showSwipe(currentTarget, ready ? 'ready' : 'pulling', right)
    },
    onPointerUp: ({currentTarget}: PointerEvent<HTMLElement>) => {
      const ready = currentTarget.dataset.swipe === 'ready'
      end(currentTarget)
      if (ready) onSwipe?.()
    },
    onPointerCancel: ({currentTarget}: PointerEvent<HTMLElement>) => end(currentTarget),
  }
}

/** The last place in the window of a mouse, or of a pen held over the screen. Not its place on the screen, which WebKit doesn't always say. */
let at = {x: -1, y: -1}
let press = {x: -1, y: -1, time: -Infinity}
/** Whether a hand moved it there with the event that's going on. Safari also says so when only the page moved, and a hand trembles
 *  between the two halves of a double click. */
let isByHand = false
addEventListener('pointermove', ({pointerType, clientX: x, clientY: y, timeStamp}: globalThis.PointerEvent) => {
  isByHand = false
  if (pointerType === 'touch') return
  const isTrembling = timeStamp - press.time < SECOND_TAP_MS && Math.hypot(x - press.x, y - press.y) <= MOVED_PX
  isByHand = !isTrembling && (x !== at.x || y !== at.y)
  at = {x, y}
}, true)
addEventListener('pointerdown', ({clientX: x, clientY: y, timeStamp: time}: globalThis.PointerEvent) => { press = {x, y, time} }, true)

/** Whether someone points at something without pressing, and the props that find out. What only comes to be under the mouse doesn't count:
 *  buttons that show up for it would take the second half of a double click that was for something else. `isPart` leaves out some of what's in it. */
export const usePointedAt = (isPart: (event: PointerEvent) => boolean) => {
  const [pointedAt, setPointedAt] = useState<Element | null>(null)
  useEffect(() => {
    if (!pointedAt) return
    // A sheet in there that closes under the mouse takes the event for leaving with it.
    const look = ({target}: Event) => { if (!pointedAt.contains(target as Node)) setPointedAt(null) }
    addEventListener('pointermove', look, true)
    return () => removeEventListener('pointermove', look, true)
  }, [pointedAt])
  return [pointedAt !== null, {
    onPointerMoveCapture: (event: PointerEvent) => { if (isByHand && event.buttons === 0) setPointedAt(isPart(event) ? event.currentTarget : null) },
    onPointerLeave: () => setPointedAt(null),
  }] as const
}

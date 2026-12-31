import {useEffect, useEffectEvent, useRef, useState, type MouseEvent, type PointerEvent} from 'react'
import {dropFurtherTaps, SECOND_TAP_MS} from './settled'

const HOLD_MS = 450
const MOVED_PX = 10

const PRESSED = 'a, button, input, audio, video'
/** Things that have a use of their own for being pressed, unless they give it up with `data-hold`. */
const CONTROLS = `:is(${PRESSED}):not([data-hold])`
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
    cancel()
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
      if (press.current) hold() // a finger, before our own timer
      else if (!held.current) onHold()
    },
  }
}

/** These have a use of their own for a tap, however fast the next one comes. What isn't a control says so with `data-own-taps`. */
const TAKES_TAPS = `:is(${PRESSED}, textarea, select, summary, label, dialog, [role=button], [data-own-taps])`
const TAPS_APART_PX = 40
interface Tap { x: number; y: number; time: number }
const apart = (one: Tap, other: Tap) => Math.hypot(one.x - other.x, one.y - other.y)
const tapOf = ({clientX: x, clientY: y, timeStamp: time}: PointerEvent): Tap => ({x, y, time})

/** Adds to the props of an element (those of `useHold`) that a finger can tap it twice. Not a mouse: two clicks select a word.
 *  Nothing waits for the second tap, so whatever the first one does, it does at once. */
export const useDoubleTap = (onDoubleTap: () => void, props: ReturnType<typeof useHold>) => {
  const touch = useRef<Tap & {pointerId: number} | null>(null)
  const last = useRef<Tap | null>(null)
  const forget = () => {
    touch.current = null
    last.current = null
  }
  return {
    ...props,
    onPointerDown: (event: PointerEvent) => {
      props.onPointerDown?.(event)
      const {pointerId, pointerType, isPrimary, target} = event
      if (pointerType !== 'touch' || !isPrimary || (target as Element).closest(TAKES_TAPS)) return forget()
      touch.current = {...tapOf(event), pointerId}
    },
    onPointerMove: (event: PointerEvent) => {
      props.onPointerMove?.(event)
      if (touch.current?.pointerId === event.pointerId && apart(touch.current, tapOf(event)) > MOVED_PX) forget()
    },
    onPointerUp: (event: PointerEvent) => {
      props.onPointerUp?.()
      const [began, before, now] = [touch.current, last.current, tapOf(event)]
      if (began?.pointerId !== event.pointerId) return
      forget()
      if (now.time - began.time >= HOLD_MS) return
      const isSecond = before && began.time - before.time < SECOND_TAP_MS && apart(before, now) <= TAPS_APART_PX
      if (!isSecond) return void (last.current = now)
      dropFurtherTaps(event) // or a third would hit what has just come there, and a fourth undo it all
      onDoubleTap()
    },
    onPointerCancel: () => {
      props.onPointerCancel?.()
      forget()
    },
    // On Android that's how holding begins, before our own timer.
    onContextMenu: (event: MouseEvent) => {
      forget()
      props.onContextMenu?.(event)
    },
  }
}

const SWIPE_PX = 56
/** An iPhone goes back when a swipe starts at the edge of the screen. */
const SCREEN_EDGE_PX = 24
declare global {
  interface WheelEvent {
    /** Whether it's only the movement running out after the fingers were lifted. Chromium has it since 151, Safari and Firefox don't. */
    readonly momentum?: boolean
  }
}
/** These move sideways themselves, or lie over what's swiped. Anything else that does can stop `pointerdown` and `wheel` from bubbling. */
const OWN_GESTURES = 'input, textarea, pre, table, audio, video, dialog'
/** Farther than with a finger, because a touchpad speeds up. */
const TOUCHPAD_PX = 100
/** What goes beyond doesn't count, or a fast swipe could hardly be taken back. */
const FARTHEST_PX = 160
/** After this long without a `wheel`, the next one begins something new. */
const QUIET_MS = 150
/** That long while something is pulled, and then the fingers count as lifted. They may only be resting, which no browser tells. */
const REST_MS = 300

/** How far a swipe to the right has pulled something: with the finger at first, then less and less. */
export const pull = (dragged: number): number => {
  const distance = Math.max(0, dragged)
  return distance <= SWIPE_PX ? distance : SWIPE_PX + 24 * (1 - Math.exp((SWIPE_PX - distance) / 40))
}

const isSideways = (right: number, down: number) => right >= Math.abs(down) * 1.5

/** One `wheel` of a swipe, and how far it went. */
type Step = {time: number; by: number}
const RUNNING_OUT_MS = 100
/** Whether the last steps are only the movement running out, after the fingers were lifted. Then they get a little smaller all the time.
 *  Fingers tremble, and stop sooner. */
const isRunningOut = (steps: readonly Step[]): boolean => {
  const [first, last] = [steps[0]!, steps.at(-1)!]
  return steps.length >= 5 && last.time - first.time >= RUNNING_OUT_MS
    && steps.every(({by}, i) => i === 0 || by <= steps[i - 1]!.by)
    && last.by <= first.by * .9 && last.by >= first.by * .4
    && steps.reduce((sum, {by}) => sum + by, 0) >= 30 // slower ones are over soon, and more like fingers
}

/** What to do for each element that can be swiped. */
const swipes = new WeakMap<EventTarget, () => void>()
/** What two fingers on a touchpad are doing. One for the whole page, because it belongs to what it began `on`:
 *  while a conversation scrolls, other messages come to be under the mouse. After a swipe, it's `rolling` on, and `by` is the smallest step since. */
let wheeling = {on: null as HTMLElement | null, last: -Infinity, by: 0, momentum: undefined as boolean | undefined, right: 0, down: 0, steps: [] as Step[], is: 'over' as 'new' | 'swiping' | 'rolling' | 'over'}
let resting: ReturnType<typeof setTimeout> | undefined

const stopSwiping = (is: 'rolling' | 'over') => {
  clearTimeout(resting)
  if (wheeling.is === 'swiping') showSwipe(wheeling.on!, null)
  wheeling.is = is
}
const letGo = () => {
  const {on, is, right} = wheeling
  stopSwiping('rolling')
  if (is === 'swiping' && right >= TOUCHPAD_PX) swipes.get(on!)?.()
}
/** Whether fingers are back on the touchpad while it still rolls on from before. */
const isNewTouch = ({momentum, timeStamp}: WheelEvent, by: number) =>
  momentum === undefined ? wheeling.is === 'rolling' && by > 2 * Math.max(1, wheeling.by) * Math.max(1, (timeStamp - wheeling.last) / 16)
    : wheeling.momentum === true && !momentum

let followed: WheelEvent | undefined
/** Each `wheel` counts once: where a message can be swiped, before that decides what to prevent, and otherwise once it has come all the way up. */
const follow = (event: WheelEvent) => {
  if (event === followed) return
  followed = event
  // `deltaMode` is read first, or Firefox says that the wheel of a mouse counts pixels too.
  const {deltaMode, deltaX, deltaY, ctrlKey, shiftKey, target, timeStamp, momentum} = event
  const by = -deltaX
  if (timeStamp - wheeling.last > (wheeling.is === 'swiping' ? REST_MS : QUIET_MS) || isNewTouch(event, by)) {
    letGo()
    const isFree = target instanceof Element && !target.closest(OWN_GESTURES)
    const on = isFree ? event.composedPath().find(element => swipes.has(element)) as HTMLElement | undefined : undefined
    wheeling = {...wheeling, on: on ?? null, right: 0, down: 0, steps: [], is: on ? 'new' : 'over'}
  }
  Object.assign(wheeling, {last: timeStamp, by: wheeling.is === 'rolling' ? Math.min(by, wheeling.by) : by, momentum})
  if (wheeling.is === 'rolling' || wheeling.is === 'over') return
  // Pinching comes with Ctrl, and Shift turns the wheel of a mouse sideways.
  if (ctrlKey || shiftKey || deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return stopSwiping('over')
  // The first of these is the only thing that ever says the fingers were lifted, and only in Chromium.
  if (momentum) return letGo()

  const down = wheeling.down + deltaY
  let right = wheeling.right + by
  if (wheeling.is === 'new') {
    Object.assign(wheeling, {right, down})
    if (Math.hypot(right, down) <= MOVED_PX) return
    if (!isSideways(right, down)) return stopSwiping('over')
    wheeling.is = 'swiping'
    right = Math.min(right, TOUCHPAD_PX - 1) // a mouse whose wheel tilts sends more than that at once
  }
  if (Math.abs(down) > Math.max(MOVED_PX, Math.abs(right))) return stopSwiping('over')
  const beyond = Math.max(1, right / FARTHEST_PX)
  Object.assign(wheeling, {right: right / beyond, down: down / beyond})
  showSwipe(wheeling.on!, wheeling.right >= TOUCHPAD_PX ? 'ready' : 'pulling', wheeling.right * SWIPE_PX / TOUCHPAD_PX)
  clearTimeout(resting)
  resting = setTimeout(letGo, REST_MS)

  if (momentum !== undefined) return
  const {steps} = wheeling
  steps.push({time: timeStamp, by})
  while (steps.length > 1 && timeStamp - steps[1]!.time >= RUNNING_OUT_MS) steps.shift()
  // Some of the way wasn't the fingers' doing then, but nobody can tell how much, and what was shown is what has to happen.
  if (isRunningOut(steps)) letGo()
}
addEventListener('wheel', follow, {passive: true})
// Whoever presses something has moved on. Not `over`, because it may still roll.
addEventListener('pointerdown', () => { if (wheeling.is === 'swiping') stopSwiping('rolling') }, true)

/** The same swipe with two fingers on a touchpad. */
const useTouchpadSwipe = (onSwipe: (() => void) | null) => {
  const ref = useRef<HTMLLIElement>(null)
  const swiped = useEffectEvent(() => onSwipe?.())
  const canSwipe = !!onSwipe
  useEffect(() => {
    const element = ref.current
    if (!element || !canSwipe) return
    // Or Safari may go back a page. It has to be the first one already, which can be a little slanted, and what still rolls on afterwards.
    const onWheel = (event: WheelEvent) => {
      follow(event)
      const [right, down] = [-event.deltaX, event.deltaY]
      const {is} = wheeling
      if (is === 'swiping' || is === 'new' && right > 0 && right >= Math.abs(down) || is === 'rolling' && isSideways(right, down)) event.preventDefault()
    }
    swipes.set(element, () => swiped())
    // Not through React, whose wheel listeners can't keep the page from going back.
    element.addEventListener('wheel', onWheel, {passive: false})
    return () => {
      swipes.delete(element)
      element.removeEventListener('wheel', onWheel)
      if (wheeling.on === element) stopSwiping('over')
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

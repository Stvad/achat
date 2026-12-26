import {useRef, type MouseEvent, type PointerEvent} from 'react'

const DRAG_PX = 6
/** From here on a still press is a long press (`useHold` in the shell). */
const LONG_MS = 400

export interface Drag {
  onTap?(x: number): void
  /** `by` counts from where the finger went down. */
  onDrag(position: {by: number; x: number}): void
  /** After a last `onDrag` with the place where the finger left. */
  onDrop?(x: number): void
  /** The browser took over, for example to scroll. */
  onCancel?(): void
}

/** Props for an element that can be tapped, and dragged sideways. Give it `touch-action: pan-y`,
 *  so that moving up or down still scrolls. */
export const useSidewaysDrag = (drag: Drag, {ownsLongPress = false} = {}) => {
  const press = useRef<{x: number; at: number; dragging: boolean} | null>(null)
  const settled = useRef(false)
  return {
    onPointerDown: (event: PointerEvent) => {
      if (ownsLongPress) event.stopPropagation()
      if (event.button !== 0 || !event.isPrimary) return
      settled.current = false
      press.current = {x: event.clientX, at: event.timeStamp, dragging: false}
    },
    onPointerMove: (event: PointerEvent) => {
      const at = press.current
      if (!at) return
      // A mouse let go of somewhere else.
      if (!event.buttons) return void (press.current = null)
      const by = event.clientX - at.x
      if (!at.dragging) {
        if (Math.abs(by) < DRAG_PX) return
        at.dragging = true
        // For the message around it the press is over: no menu, and no gesture of its own.
        event.currentTarget.parentElement?.dispatchEvent(new PointerEvent('pointercancel', {bubbles: true}))
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      drag.onDrag({by, x: event.clientX})
    },
    onPointerUp: (event: PointerEvent) => {
      const at = press.current
      if (!at) return
      press.current = null
      settled.current = true
      if (at.dragging) {
        // Here, not from what the last move rendered: a quick finger lifts before that.
        drag.onDrag({by: event.clientX - at.x, x: event.clientX})
        drag.onDrop?.(event.clientX)
      }
      else if (ownsLongPress || event.timeStamp - at.at < LONG_MS) drag.onTap?.(event.clientX)
    },
    onPointerCancel: () => {
      if (press.current?.dragging) drag.onCancel?.()
      press.current = null
    },
    // A screen reader's double tap arrives as a click alone.
    onClick: (event: MouseEvent) => {
      if (!settled.current) drag.onTap?.(event.clientX)
      settled.current = false
    },
    onContextMenu: (event: MouseEvent) => {
      if (!ownsLongPress) return
      event.preventDefault()
      event.stopPropagation()
    },
  }
}

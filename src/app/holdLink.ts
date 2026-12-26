import {useEffect, useRef, type PointerEvent} from 'react'

const HOLD_MS = 450
const MOVED_PX = 10

/** Props for a link that opens a menu of ours when held or right-clicked, instead of the browser's.
 *  With null it's an ordinary link. */
export const useHoldLink = (onHold: (() => void) | null) => {
  const press = useRef<{timer: ReturnType<typeof setTimeout>; x: number; y: number} | null>(null)
  const held = useRef(false)
  const cancel = () => {
    clearTimeout(press.current?.timer)
    press.current = null
  }
  const open = () => {
    cancel()
    held.current = true
    onHold?.()
  }
  useEffect(() => cancel, [])
  if (!onHold) return {}
  return {
    onPointerDown: ({pointerType, clientX: x, clientY: y}: PointerEvent) => {
      cancel()
      held.current = false
      if (pointerType !== 'mouse') press.current = {x, y, timer: setTimeout(open, HOLD_MS)}
    },
    onPointerMove: ({clientX, clientY}: PointerEvent) => {
      if (press.current && Math.hypot(clientX - press.current.x, clientY - press.current.y) > MOVED_PX) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: {preventDefault(): void}) => {
      event.preventDefault()
      if (press.current) open() // a finger, before our own timer
      else if (!held.current) onHold()
    },
    /** Letting go after a long press counts as a tap, which would follow the link. */
    onClick: (event: {preventDefault(): void}) => {
      if (held.current) event.preventDefault()
      held.current = false
    },
  }
}

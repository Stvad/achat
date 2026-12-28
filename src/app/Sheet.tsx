import {useEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {SECOND_TAP_MS} from './settled'
import {isEnterFromBefore} from './shortcuts/typing'

/** Comes up from the bottom on a phone, and sits in the middle of a big screen, or `above` something
 *  there. Tapping outside it or going back closes it. `children` gets a function that closes it.
 *  `describedBy` is the id of what a screen reader says after `label`. */
export const Sheet = ({label, describedBy, above, wide, onClose, children}: {label: string; describedBy?: string; above?: DOMRect; wide?: boolean; onClose: () => void; children: (close: () => void) => ReactNode}) => {
  const dialog = useRef<HTMLDialogElement>(null)
  /** Where the last press in the sheet began. Null at first: lifting the finger that opened the
   *  sheet can end on the backdrop, or on a button that has just appeared under it. */
  const pressed = useRef<EventTarget | null>(null)
  /** When it opened, and where the browser put the focus then. */
  const opened = useRef<{at: number; focus: Element | null}>({at: Infinity, focus: null})
  useEffect(() => {
    const at = performance.now()
    dialog.current?.showModal()
    opened.current = {at, focus: document.activeElement}
  }, [])
  const close = () => dialog.current?.close()
  return (
    <dialog className="sheet" ref={dialog} onClose={onClose} aria-label={label} aria-describedby={describedBy} data-above={above && ''} data-wide={wide || undefined}
      style={above && {'--sheet-left': `${above.left}px`, '--sheet-bottom': `${innerHeight - above.top}px`} as CSSProperties}
      onKeyDownCapture={e => { // the second Enter of two was for what the first one was for, unless somebody went to something else in here
        const {at, focus} = opened.current
        if (e.target !== focus || !isEnterFromBefore(at, e.nativeEvent)) return
        e.preventDefault()
        e.stopPropagation()
      }}
      onPointerDownCapture={e => { pressed.current = e.target }}
      onMouseDownCapture={e => { if (!pressed.current) e.preventDefault() }} // or that button would get the focus
      onClickCapture={e => {
        const byKeyboard = e.detail === 0
        if (pressed.current || byKeyboard) return
        e.stopPropagation()
        e.preventDefault() // or a form would be sent all the same
      }}
      onClick={e => { // nor does the second half of the double tap that opened it close it
        const isOutside = pressed.current === e.currentTarget && e.target === e.currentTarget
        if (isOutside && e.timeStamp - opened.current.at >= SECOND_TAP_MS) close()
      }}>
      {children(close)}
    </dialog>
  )
}

/** Draws something in whichever sheet was opened last, or in its own place while there's none: outside of an open sheet nothing can be
 *  tapped, whatever lies on top. It's drawn anew when that changes. */
export const OverSheets = ({children}: {children: ReactNode}) => {
  const [top, setTop] = useState<Element | null>(null)
  useEffect(() => {
    let inOrder: readonly Element[] = []
    const look = () => {
      const open = [...document.querySelectorAll('dialog[open]')]
      inOrder = [...inOrder.filter(sheet => open.includes(sheet)), ...open.filter(sheet => !inOrder.includes(sheet))]
      setTop(inOrder.at(-1) ?? null)
    }
    look()
    const watching = new MutationObserver(look)
    watching.observe(document.body, {subtree: true, childList: true, attributeFilter: ['open']})
    return () => watching.disconnect()
  }, [])
  return top ? createPortal(children, top) : children
}
export const closeSheets = () => document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(sheet => sheet.close())

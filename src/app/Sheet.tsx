import {useEffect, useRef, type ReactNode} from 'react'

/** Comes up from the bottom on a phone, and sits in the middle of a big screen. Tapping outside it
 *  or going back closes it. `children` gets a function that closes it. */
export const Sheet = ({label, onClose, children}: {label: string; onClose: () => void; children: (close: () => void) => ReactNode}) => {
  const dialog = useRef<HTMLDialogElement>(null)
  /** Where the last press in the sheet began. Null at first: lifting the finger that opened the
   *  sheet can end on the backdrop, or on a button that has just appeared under it. */
  const pressed = useRef<EventTarget | null>(null)
  useEffect(() => dialog.current?.showModal(), [])
  const close = () => dialog.current?.close()
  return (
    <dialog className="sheet" ref={dialog} onClose={onClose} aria-label={label}
      onPointerDownCapture={e => { pressed.current = e.target }}
      onClickCapture={e => {
        const byKeyboard = e.detail === 0
        if (!pressed.current && !byKeyboard) e.stopPropagation()
      }}
      onClick={e => pressed.current === e.currentTarget && e.target === e.currentTarget && close()}>
      {children(close)}
    </dialog>
  )
}

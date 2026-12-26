import {useEffect, useRef, useState, type PointerEvent} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useComposers} from './context'
import type {MessageAction} from './extensionPoints'

const HOLD_MS = 450
const MOVED_PX = 10

/** Things that have a use of their own for being pressed, unless they give it up with `data-hold`. */
const CONTROLS = ':is(a, button, input, audio, video):not([data-hold])'

/** Props for an element that opens something when held, or right-clicked with a mouse. iPhones
 *  send no `contextmenu` for a long press, hence the timer. With null, the browser's own menu
 *  opens as usual. */
export const useHold = (onHold: (() => void) | null) => {
  const press = useRef<{timer: ReturnType<typeof setTimeout>; x: number; y: number} | null>(null)
  const cancel = () => {
    clearTimeout(press.current?.timer)
    press.current = null
  }
  useEffect(() => cancel, [])
  if (!onHold) return {}
  return {
    onPointerDown: (event: PointerEvent) => {
      cancel()
      if (event.pointerType === 'mouse' || (event.target as Element).closest(CONTROLS)) return
      press.current = {x: event.clientX, y: event.clientY, timer: setTimeout(onHold, HOLD_MS)}
    },
    onPointerMove: ({clientX, clientY}: PointerEvent) => {
      if (press.current && Math.hypot(clientX - press.current.x, clientY - press.current.y) > MOVED_PX) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: {preventDefault(): void; target: EventTarget}) => {
      // The browser's own menu is more use there, or on selected text.
      if ((event.target as Element).closest(CONTROLS) || getSelection()?.toString()) return
      event.preventDefault()
      onHold()
    },
  }
}

export const MessageMenu = ({message, actions, onClose}: {message: Message; actions: readonly MessageAction[]; onClose: () => void}) => {
  const chat = useChat()
  const composers = useComposers()
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  /** Whether the press began on the backdrop. Lifting the finger that opened the menu ends there too. */
  const pressed = useRef(false)
  useEffect(() => dialog.current?.showModal(), [])

  const run = async (action: MessageAction) => {
    setError('')
    try {
      await action.run(message, {chat, compose: mode => {
        dialog.current?.close() // first, because the text box can't take the focus while it's open
        composers.start(message.roomId, mode)
      }})
      dialog.current?.close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <dialog className="sheet" ref={dialog} onClose={onClose} aria-label="Message options"
      onPointerDown={e => { pressed.current = e.target === e.currentTarget }}
      onClick={e => pressed.current && e.target === e.currentTarget && e.currentTarget.close()}>
      <ul>
        {actions.map(action => (
          <li key={action.id}><button className={action.destructive ? 'destructive' : undefined} onClick={() => void run(action)}>{action.label}</button></li>
        ))}
      </ul>
      {error && <p className="error pad" role="alert">{error}</p>}
    </dialog>
  )
}

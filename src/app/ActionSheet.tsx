import {useEffect, useRef, useState, type ReactNode} from 'react'

export interface SheetAction {
  id: string
  label: string
  destructive?: boolean
  run(): void | Promise<void>
}

/** Things to do with something, at the bottom of a phone's screen where a thumb reaches. */
export const ActionSheet = ({label, heading, actions, onClose}: {label: string; heading?: ReactNode; actions: readonly SheetAction[]; onClose: () => void}) => {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  /** Whether the press began on the backdrop. Lifting the finger that opened the menu ends there too. */
  const pressed = useRef(false)
  useEffect(() => dialog.current?.showModal(), [])
  const run = async (action: SheetAction) => {
    setError('')
    try {
      await action.run()
      dialog.current?.close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <dialog className="sheet" ref={dialog} onClose={onClose} aria-label={label}
      onPointerDown={e => { pressed.current = e.target === e.currentTarget }}
      onClick={e => pressed.current && e.target === e.currentTarget && e.currentTarget.close()}>
      {heading && <div className="sheet-heading">{heading}</div>}
      <ul>
        {actions.map(action => (
          <li key={action.id}><button className={action.destructive ? 'destructive' : undefined} onClick={() => void run(action)}>{action.label}</button></li>
        ))}
      </ul>
      {error && <p className="error pad" role="alert">{error}</p>}
    </dialog>
  )
}

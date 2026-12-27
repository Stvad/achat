import {useState, type ReactNode} from 'react'
import {Sheet} from './Sheet'

export interface SheetAction {
  id: string
  label: string
  destructive?: boolean
  /** The keys that do the same without the sheet. */
  keys?: string
  /** The sheet closes afterwards. `close` is for what has to happen once it's gone. */
  run(close: () => void): void | Promise<void>
}

/** Things to do with something, at the bottom of a phone's screen where a thumb reaches. The destructive
 *  ones come last, away from what's used every day. */
export const ActionSheet = ({label, describedBy, heading, top, actions, onClose}: {
  label: string
  describedBy?: string
  heading?: ReactNode
  /** Shown above the actions. */
  top?: (close: () => void) => ReactNode
  actions: readonly SheetAction[]
  onClose: () => void
}) => {
  const [error, setError] = useState('')
  const ordered = actions.toSorted((a, b) => Number(!!a.destructive) - Number(!!b.destructive))
  const run = async (action: SheetAction, close: () => void) => {
    setError('')
    try {
      await action.run(close)
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Sheet label={label} describedBy={describedBy} onClose={onClose}>{close => (
      <>
        {heading && <div className="sheet-heading">{heading}</div>}
        {top?.(close)}
        <ul>
          {ordered.map(action => (
            <li key={action.id}><button className={action.destructive ? 'destructive' : undefined} onClick={() => void run(action, close)}>{action.label}{action.keys && <kbd aria-hidden>{action.keys}</kbd>}</button></li>
          ))}
        </ul>
        {error && <p className="error pad" role="alert">{error}</p>}
      </>
    )}</Sheet>
  )
}

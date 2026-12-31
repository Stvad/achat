import {useState, type ReactNode} from 'react'
import {dropSecondTap} from './settled'
import {Sheet} from './Sheet'

export interface SheetAction {
  id: string
  label: string
  destructive?: boolean
  /** The keys that do the same. This only shows them: `shortcuts/menu.ts` is what makes them work in a message's menu. */
  keys?: string
  /** The sheet closes afterwards. `close` is for what has to happen once it's gone. */
  run(close: () => void): void | Promise<void>
}

/** The destructive ones come last, away from what's used every day. `onDone` is called after one that worked, which may have led elsewhere by then. */
export const ActionList = ({actions, onDone = () => {}}: {actions: readonly SheetAction[]; onDone?: () => void}) => {
  const [error, setError] = useState('')
  const ordered = actions.toSorted((a, b) => Number(!!a.destructive) - Number(!!b.destructive))
  const run = async (action: SheetAction) => {
    setError('')
    try {
      await action.run(onDone)
      onDone()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <ul className="actions">
        {ordered.map(action => (
          <li key={action.id}><button className={action.destructive ? 'destructive' : undefined} data-action={action.id} onClick={event => {
            if (event.detail > 0) dropSecondTap(event) // or it would run this again, or hit what comes in its place. A key isn't over anything
            void run(action)
          }}>{action.label}{action.keys && <kbd aria-hidden>{action.keys}</kbd>}</button></li>
        ))}
      </ul>
      {error && <p className="error pad" role="alert">{error}</p>}
    </>
  )
}

/** Things to do with something, at the bottom of a phone's screen where a thumb reaches. */
export const ActionSheet = ({label, describedBy, heading, top, actions, onClose}: {
  label: string
  describedBy?: string
  heading?: ReactNode
  /** Shown above the actions. */
  top?: (close: () => void) => ReactNode
  actions: readonly SheetAction[]
  onClose: () => void
}) => (
  <Sheet label={label} describedBy={describedBy} onClose={onClose}>{close => (
    <>
      {heading && <div className="sheet-heading">{heading}</div>}
      {top?.(close)}
      <ActionList actions={actions} onDone={close} />
    </>
  )}</Sheet>
)

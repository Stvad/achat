import type {ReactNode} from 'react'
import './recovery.css'

interface Props {
  backup: 'closed' | 'none'
  className: string
  busy: boolean
  onRetry: () => void
  onNew: () => void
  onLeave: () => void
  children: ReactNode
}

/** The recovery key was right, but there's no backup that it opens. Nothing changes unless they choose a new one. */
export const BackupQuestion = ({backup, className, busy, onRetry, onNew, onLeave, children}: Props) => (
  <section className={`${className} backup-question`} aria-label="Backup">
    {backup === 'closed' ? (
      <>
        <p><strong>Your key is right, but the backup of your messages didn’t open.</strong> Nothing was changed. New messages work, but some old ones may stay locked here.</p>
        <p>Do you still see your old messages on another device? Then make a new recovery key there, and enter that one here. It opens the backup.</p>
        <p>If not, you can make a new backup. The old one may hold the only copy of some keys. The server keeps it, but your apps stop using it, so what only it can open stays locked.</p>
      </>
    ) : (
      <p><strong>Your key is right, but your account has no backup of your messages.</strong> Without one, losing your devices means losing your messages.</p>
    )}
    {children}
    <span className="choices">
      {backup === 'closed' && <button className="chip" disabled={busy} onClick={onRetry}>Try again</button>}
      <button className="chip" disabled={busy} onClick={onNew}>Make a new backup</button>
      <button className="chip" disabled={busy} onClick={onLeave}>Not now</button>
    </span>
  </section>
)

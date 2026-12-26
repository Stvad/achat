import type {ReactNode} from 'react'
import type {Backup} from '@/engine/recovery'
import './recovery.css'

type Closed = Exclude<Backup, 'opened'>
interface Props {
  backup: Closed
  className: string
  busy: boolean
  onTurnOn: () => void
  onLeave: () => void
  children: ReactNode
}

const WORDS: Record<Closed, [text: ReactNode, action: string]> = {
  closed: [
    <>
      <p><strong>Your key is right, but it doesn’t open the backup of your messages.</strong> Nothing was changed. New messages work, but some old ones may stay locked here.</p>
      <p>Do you still see your old messages on another device? Then go on there, under “Recovery”: make a new recovery key, or a new backup if it asks for a key too. That device has what your old messages need.</p>
      <p>If not, you can make a new backup here. The old one may hold the only copy of some keys. The server keeps it, but your apps stop using it, so what only it can open stays locked.</p>
    </>, 'Make a new backup',
  ],
  none: [
    <p><strong>Your key is right, but your account has no backup of your messages.</strong> Without one, losing your devices means losing your messages.</p>, 'Make a new backup',
  ],
  off: [
    <p><strong>Your key is right, but another app turned off the backup of your messages.</strong> While it’s off, losing your devices means losing your new messages.</p>, 'Turn it on',
  ],
}

/** The recovery key was right, but the backup isn't on. Nothing changes unless they choose it. */
export const BackupQuestion = ({backup, className, busy, onTurnOn, onLeave, children}: Props) => (
  <section className={`${className} backup-question`} aria-label="Backup">
    {WORDS[backup][0]}
    {children}
    <span className="choices">
      <button className="chip" disabled={busy} onClick={onTurnOn}>{busy ? 'One moment…' : WORDS[backup][1]}</button>
      <button className="chip" disabled={busy} onClick={onLeave}>Not now</button>
    </span>
  </section>
)

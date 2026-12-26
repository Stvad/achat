import {useEffect, useState, type FormEvent, type ReactNode} from 'react'
import {turnOnBackup, unlockWithRecoveryKey, type Backup, type Me} from '@/engine/recovery'
import {useStayOpen} from '../context'
import {BackupQuestion} from './BackupQuestion'
import {useAttempt} from './useRecovery'

interface Props {
  me: Me
  className: string
  /** Asks to keep this on the screen, whatever happens to the state, until told otherwise. */
  onHold?: (on: boolean) => void
  /** Goes before the button. */
  children?: ReactNode
}

/** Takes the recovery key on a device that needs it. */
export const UnlockForm = ({me, className, onHold, children}: Props) => {
  const [key, setKey] = useState('')
  /** Set once the key was right, as long as the backup isn't on. */
  const [backup, setBackup] = useState<Exclude<Backup, 'opened'> | null>(null)
  const {busy, error, attempt, clear} = useAttempt()
  const isNeeded = busy || backup !== null
  useStayOpen(isNeeded)
  useEffect(() => {
    if (!isNeeded) return
    onHold?.(true)
    return () => onHold?.(false)
  }, [isNeeded, onHold])
  const leave = () => {
    setKey('')
    setBackup(null)
    clear()
  }
  const problem = error && <p className="error" role="alert">{error}</p>
  if (backup) return (
    <BackupQuestion backup={backup} className={className} busy={busy} onLeave={leave}
      onTurnOn={() => void attempt(async () => {
        await turnOnBackup(me, key)
        leave()
      })}>{problem}</BackupQuestion>
  )
  return (
    <form className={className} onSubmit={(event: FormEvent) => {
      event.preventDefault()
      void attempt(async () => {
        const found = await unlockWithRecoveryKey(me, key)
        if (found === 'opened') leave()
        else setBackup(found)
      })
    }}>
      <label>Recovery key or passphrase
        <input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="current-password" required autoFocus />
      </label>
      {children}
      <button className="primary" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock'}</button>
      {problem}
    </form>
  )
}

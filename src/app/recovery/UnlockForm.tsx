import {useState, type FormEvent, type ReactNode} from 'react'
import {makeNewBackup, unlockWithRecoveryKey, type Backup, type Me} from '@/engine/recovery'
import {useStayOpen} from '../context'
import {BackupQuestion} from './BackupQuestion'
import {useAttempt} from './useRecovery'

/** Takes the recovery key on a device that needs it. `children` go before the button. */
export const UnlockForm = ({me, className, children}: {me: Me; className: string; children?: ReactNode}) => {
  const [key, setKey] = useState('')
  /** Set once the key was right, as long as the backup isn't open. */
  const [backup, setBackup] = useState<Exclude<Backup, 'opened'> | null>(null)
  const {busy, error, attempt} = useAttempt()
  useStayOpen(busy || backup !== null)
  const leave = () => {
    setKey('')
    setBackup(null)
  }
  const unlock = () => attempt(async () => {
    const found = await unlockWithRecoveryKey(me, key)
    if (found === 'opened') leave()
    else setBackup(found)
  })
  const problem = error && <p className="error" role="alert">{error}</p>
  if (backup) return (
    <BackupQuestion backup={backup} className={className} busy={busy} onRetry={() => void unlock()} onLeave={leave}
      onNew={() => void attempt(async () => {
        await makeNewBackup(me, key)
        leave()
      })}>{problem}</BackupQuestion>
  )
  return (
    <form className={className} onSubmit={(event: FormEvent) => {
      event.preventDefault()
      void unlock()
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

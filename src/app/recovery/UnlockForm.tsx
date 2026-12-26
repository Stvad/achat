import {useState, type FormEvent, type ReactNode} from 'react'
import type {Engine} from '@/engine/engine'
import {unlockWithRecoveryKey} from '@/engine/recovery'
import {useStayOpen} from '../context'
import {useAttempt} from './useRecovery'

/** Takes the recovery key on a device that needs it. `children` go before the button. */
export const UnlockForm = ({engine, className, children}: {engine: Engine; className: string; children?: ReactNode}) => {
  const [key, setKey] = useState('')
  const {busy, error, attempt} = useAttempt()
  useStayOpen(busy)
  const unlock = (event: FormEvent) => {
    event.preventDefault()
    void attempt(async () => {
      await unlockWithRecoveryKey(engine, key)
      setKey('')
    })
  }
  return (
    <form className={className} onSubmit={unlock}>
      <label>Recovery key or passphrase
        <input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="current-password" required autoFocus />
      </label>
      {children}
      <button className="primary" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

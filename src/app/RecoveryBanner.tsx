import {useEffect, useState, type FormEvent} from 'react'
import {unlockWithRecoveryKey, watchEncryptionStatus, type EncryptionStatus} from '@/matrix/encryption'
import type {Connection} from '@/matrix/client'

export const RecoveryBanner = ({connection: {client, recoveryKeys}}: {connection: Connection}) => {
  const [status, setStatus] = useState<EncryptionStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => watchEncryptionStatus(client, setStatus), [client])

  const unlock = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await unlockWithRecoveryKey(client, recoveryKeys, key)
      setKey('')
      setOpen(false)
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  if (!status || status === 'ready') return null
  if (status === 'no-recovery')
    return <aside className="banner">Your account has no recovery key, so achat can’t read older encrypted messages. Set one up in Element.</aside>
  if (!open)
    return (
      <aside className="banner">
        <span>Unlock your encrypted history on this device.</span>
        <button className="chip" onClick={() => setOpen(true)}>Enter recovery key</button>
      </aside>
    )
  return (
    <form className="banner" onSubmit={unlock}>
      <label>Recovery key or passphrase
        <input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" required autoFocus />
      </label>
      <button className="primary" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

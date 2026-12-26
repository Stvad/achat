import {useEffect, useRef, useState, type FormEvent} from 'react'
import {cancelStartingOver, finishStartingOver, startOver} from '@/engine/recovery'
import {useAttempt, type Me} from './useRecovery'

/** For someone who has lost every way to their keys. */
export const StartOver = ({me, onKey, onBack}: {me: Me; onKey: (key: string) => void; onBack: () => void}) => {
  const {engine, userId} = me
  const [needs, setNeeds] = useState<{password: true} | {approvalAt: string} | null>(null)
  const [password, setPassword] = useState('')
  const [asked, setAsked] = useState(false)
  const {busy, error, attempt} = useAttempt()
  const waiting = useRef(false)
  useEffect(() => () => {
    if (waiting.current) cancelStartingOver(engine).catch(e => console.warn('Starting over wasn’t called off', e))
  }, [engine])

  const begin = () => attempt(async () => {
    const outcome = await startOver(engine, userId)
    if (outcome.step === 'done') return onKey(outcome.recovery_key)
    waiting.current = true
    setNeeds(outcome.step === 'approve' ? {approvalAt: outcome.url} : {password: true})
  })
  const finish = () => attempt(async () => {
    const key = await finishStartingOver(engine, userId, needs && 'password' in needs ? password : undefined)
    waiting.current = false
    onKey(key)
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void finish()
  }

  if (!needs)
    return (
      <div className="recovery">
        <h3>Start over with new keys</h3>
        <p>Only do this if you can’t find your recovery key and aren’t signed in anywhere else. <strong>It can’t be undone.</strong></p>
        <ul>
          <li>Encrypted messages from before that this device can’t read now are lost for good.</li>
          <li>Your account, rooms and friends stay. Friends may see a notice that your identity changed.</li>
          <li>Your other devices will ask for the new recovery key.</li>
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary destructive" disabled={busy} onClick={() => void begin()}>{busy ? 'One moment…' : 'Start over'}</button>
        <button className="secondary" disabled={busy} onClick={onBack}>Go back</button>
      </div>
    )
  if ('password' in needs)
    return (
      <form className="recovery" onSubmit={submit}>
        <h3>Confirm that it’s you</h3>
        <label>Your account’s password
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required autoFocus />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary destructive" disabled={busy}>{busy ? 'One moment…' : 'Delete the old keys'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onBack}>Go back</button>
      </form>
    )
  return (
    <div className="recovery">
      <h3>Confirm that it’s you</h3>
      <p>Your server wants you to approve this on its own page. Do that there, then come back here.</p>
      <a className={asked ? 'secondary' : 'primary'} href={needs.approvalAt} target="_blank" rel="noreferrer noopener"
        onClick={() => { if (!asked) { setAsked(true); void finish() } }}>Open {new URL(needs.approvalAt).host}</a>
      {busy && <p className="quiet" role="status">Waiting for your approval…</p>}
      {error && <>
        <p className="error" role="alert">The approval hasn’t arrived. Approve it there, then try again.</p>
        <button className="primary" onClick={() => void finish()}>I approved it</button>
      </>}
      <button className="secondary" onClick={onBack}>Go back</button>
    </div>
  )
}

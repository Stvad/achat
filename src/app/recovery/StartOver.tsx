import {useEffect, useState, type FormEvent} from 'react'
import {cancelStartingOver, finishStartingOver, startOver, WrongPassword, type IdentityResetStep, type Me} from '@/engine/recovery'
import {useAttempt} from './useRecovery'

/** For someone who can't get to their keys any more. */
export const StartOver = ({me, onKey, onBack}: {me: Me; onKey: (key: string) => void; onBack: () => void}) => {
  const [outcome, setOutcome] = useState<Exclude<IdentityResetStep, {step: 'done'}> | null>(null)
  const [password, setPassword] = useState('')
  const [asked, setAsked] = useState(false)
  const {busy, error, attempt} = useAttempt()
  useEffect(() => () => void cancelStartingOver(me).catch(e => console.warn('Starting over wasn’t called off', e)), [me])

  const begin = () => attempt(async () => {
    const next = await startOver(me)
    if (next.step === 'done') onKey(next.recovery_key)
    else setOutcome(next)
  })
  const finish = () => attempt(async () => {
    try {
      onKey(await finishStartingOver(me, password || undefined))
    } catch (e) {
      if (e instanceof WrongPassword) throw e
      // It may have stopped half-way, and then only beginning again goes on from there.
      setOutcome(null)
      setAsked(false)
      throw new Error('That didn’t finish. Tap “Start over” again to go on. If you just approved it, you won’t be asked again.', {cause: e})
    }
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void finish()
  }
  const problem = error && <p className="error" role="alert">{error}</p>

  switch (outcome?.step) {
    case undefined:
      return (
        <div className="recovery">
          <h3>Start over with new keys</h3>
          <p>Only do this if you can’t find your recovery key and aren’t signed in anywhere else. <strong>It can’t be undone.</strong></p>
          <ul>
            <li>Older encrypted messages and reminders that this device can’t read now are lost for good.</li>
            <li>Your account, rooms and friends stay. Friends may see a notice that your identity changed.</li>
            <li>Your other devices will ask for the new recovery key.</li>
          </ul>
          {problem}
          <button className="primary destructive" disabled={busy} onClick={() => void begin()}>{busy ? 'One moment…' : 'Start over'}</button>
          <button className="secondary" disabled={busy} onClick={onBack}>Go back</button>
        </div>
      )
    case 'password':
      return (
        <form className="recovery" onSubmit={submit}>
          <h3>Confirm that it’s you</h3>
          <label>Your account’s password
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required autoFocus />
          </label>
          {problem}
          <button className="primary destructive" disabled={busy}>{busy ? 'One moment…' : 'Delete the old keys'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={onBack}>Go back</button>
        </form>
      )
    case 'approve':
      return (
        <div className="recovery">
          <h3>Confirm that it’s you</h3>
          <p>Your server wants you to approve this on its own page. Do that there, then come back here.</p>
          <a className={asked ? 'secondary' : 'primary'} href={outcome.url} target="_blank" rel="noreferrer noopener"
            onClick={() => { if (!asked) { setAsked(true); void finish() } }}>Open {new URL(outcome.url).host}</a>
          {asked && <p className="quiet" role="status">Waiting for your approval…</p>}
          <button className="secondary" onClick={onBack}>Go back</button>
        </div>
      )
  }
}

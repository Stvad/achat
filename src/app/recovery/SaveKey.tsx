import {useState, type FormEvent} from 'react'
import {confirmKeySaved, type Me} from '@/engine/recovery'
import {save} from '../save'
import {hasPasswordManager, offerToPasswordManager} from './passwordManager'
import {useAttempt} from './useRecovery'

const compact = (text: string) => text.replace(/\s/g, '').toLowerCase()
const ASKED = 4
/** Whether what they typed shows that they have the key: its end is enough, so nobody has to type all of it. */
export const showsKey = (typed: string, key: string): boolean => [compact(key), compact(key).slice(-ASKED)].includes(compact(typed))

const fileText = (userId: string, key: string) => `Recovery key for ${userId}

${key}

achat asks for it when you sign in on a new device. It brings back your encrypted messages.
Whoever has it can read them, so don't share it with anyone.
`

/** With the day, or one from an earlier key would be hard to tell from it. */
const fileName = () => `achat recovery key ${new Date().toISOString().slice(0, 10)}.txt`

/** Shows a new recovery key, the only time it can be shown, until they prove that they saved it. */
export const SaveKey = ({me, recoveryKey, onSaved}: {me: Me; recoveryKey: string; onSaved: () => void}) => {
  const [checking, setChecking] = useState(false)
  const userId = me.session.user_id
  const [typed, setTyped] = useState('')
  /** What to do next, after a way that itself shows nothing. */
  const [next, setNext] = useState('')
  // Apart, because a phone's share sheet or password manager may never say that it's done.
  const keeping = useAttempt()
  const {busy, error, attempt} = useAttempt()

  const keep = (act: () => Promise<void>) => () => {
    setNext('')
    void keeping.attempt(act)
  }
  const copy = keep(async () => {
    await navigator.clipboard.writeText(recoveryKey)
    setNext('Copied. Now paste it somewhere safe.')
  })
  const download = keep(async () => {
    const name = fileName()
    if (await save(new Blob([fileText(userId, recoveryKey)], {type: 'text/plain'}), name))
      setNext(`Look for “${name}” in your downloads. If this device gets lost, so does that, so keep a copy somewhere else.`)
  })
  const check = (event: FormEvent) => {
    event.preventDefault()
    void attempt(async () => {
      if (!showsKey(typed, recoveryKey)) throw new Error('That isn’t how your key ends. Look at the copy you saved.')
      await confirmKeySaved(me, recoveryKey)
      onSaved()
    })
  }

  if (checking)
    return (
      <form className="recovery" onSubmit={check}>
        <h3>Do you have it?</h3>
        <label>Open the copy you saved, and type its last {ASKED} characters
          <input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Done'}</button>
        <button type="button" className="secondary" onClick={() => setChecking(false)}>Show the key again</button>
      </form>
    )
  return (
    <div className="recovery">
      <h3>Save your recovery key</h3>
      <p>achat can’t show it again. Keep it where you’ll find it without this device, and don’t share it with anyone.</p>
      <p className="recovery-key" aria-label="Recovery key">{recoveryKey.split(' ').map((part, i) => <span key={i}>{part} </span>)}</p>
      <div className="recovery-ways">
        {hasPasswordManager() && <button className="secondary" onClick={keep(() => offerToPasswordManager(userId, recoveryKey))}>Password manager</button>}
        <button className="secondary" onClick={copy}>Copy</button>
        <button className="secondary" onClick={download}>Save as a file</button>
      </div>
      <p role="status">{next}</p>
      {keeping.error && <p className="error" role="alert">That didn’t work. Try another way.</p>}
      <button className="primary" onClick={() => setChecking(true)}>I saved it</button>
    </div>
  )
}

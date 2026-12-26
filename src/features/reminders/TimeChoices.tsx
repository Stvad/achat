import {useState, useSyncExternalStore, type FormEvent} from 'react'
import {useChat} from '@/app/context'
import type {Reminder} from '@/chat/api'
import {messagePushState, subscribeToState} from '../messagePush'
import {useAttempt} from '../useAttempt'
import {formatDue, timeChoices, toField} from './times'

/** When to bring a message back. `current` is the reminder it has. */
export const TimeChoices = ({about, current, onDone}: {about: {roomId: string; eventId: string}; current: Reminder | undefined; onDone: () => void}) => {
  const chat = useChat()
  const {busy, error, attempt} = useAttempt()
  const [now] = useState(Date.now)
  const [choices] = useState(() => timeChoices(new Date(now)))
  const [own, setOwn] = useState('')
  const canRing = useSyncExternalStore(subscribeToState, messagePushState).kind === 'on'
  const run = (change: () => Promise<void>) => attempt(async () => {
    await change()
    onDone()
  })
  const setOwnTime = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const at = new Date(own).getTime()
      if (!(at > Date.now())) throw new Error('Pick a time that’s still to come.')
      await chat.reminders.set(about, at)
    })
  }
  return (
    <div className="time-choices">
      {current && <p className="quiet pad">{current.at > now ? 'You’ll be reminded: ' : 'You were reminded: '}{formatDue(current.at, now)}</p>}
      <ul>
        {choices.map(({id, label, at}) => (
          <li key={id}><button disabled={busy} onClick={() => void run(() => chat.reminders.set(about, at))}><span>{label}</span> <span className="quiet">{formatDue(at, now)}</span></button></li>
        ))}
        {current && <li><button className="destructive" disabled={busy} onClick={() => void run(() => chat.reminders.remove(current.id))}>Remove the reminder</button></li>}
      </ul>
      <form onSubmit={setOwnTime}>
        <label>Another time<input type="datetime-local" min={toField(now)} value={own} onChange={e => setOwn(e.target.value)} required /></label>
        <button className="primary" disabled={busy || !own}>Set</button>
      </form>
      {error && <p className="error pad" role="alert">{error}</p>}
      {!canRing && <p className="quiet pad">Notifications are off on this device, so here you’ll see it when you open achat.</p>}
    </div>
  )
}

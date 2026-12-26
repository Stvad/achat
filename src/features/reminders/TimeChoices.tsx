import {useEffect, useRef, useState, useSyncExternalStore, type FormEvent} from 'react'
import {useChat} from '@/app/context'
import type {Reminder} from '@/chat/api'
import {messagePushState, subscribeToState} from '../messagePush'
import {useAttempt} from '../useAttempt'
import {formatDue, timeChoices, toField} from './times'
import {useNow} from './useReminders'

/** When to bring a message back. `current` is the reminder it has. */
export const TimeChoices = ({current, onPick, onDone}: {current: Reminder | undefined; onPick: (at: number) => Promise<void>; onDone: () => void}) => {
  const chat = useChat()
  const {busy, error, attempt} = useAttempt()
  const now = useNow()
  const [own, setOwn] = useState('')
  const canRing = useSyncExternalStore(subscribeToState, messagePushState).kind === 'on'
  /** Someone may have gone elsewhere while it was saved, and mustn't be taken back from there. */
  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => { isOpen.current = false }
  }, [])
  const run = (change: () => Promise<void>) => void attempt(async () => {
    await change()
    if (isOpen.current) onDone()
  })
  const pick = (at: number) => run(async () => {
    if (!(at > Date.now())) throw new Error('Pick a time that’s still to come.')
    await onPick(at)
  })
  const pickOwn = (event: FormEvent) => {
    event.preventDefault()
    pick(new Date(own).getTime())
  }
  return (
    <div className="time-choices">
      {current && <p className="quiet pad">{current.at > now ? 'You’ll be reminded: ' : 'You were reminded: '}{formatDue(current.at, now)}</p>}
      {error && <p className="error pad" role="alert">{error}</p>}
      <ul>
        {timeChoices(new Date(now)).map(({label, at}) => (
          <li key={label}><button disabled={busy} onClick={() => pick(at)}><span>{label}</span> <span className="quiet">{formatDue(at, now)}</span></button></li>
        ))}
        {current && <li><button className="destructive" disabled={busy} onClick={() => run(() => chat.reminders.remove(current.id))}>Remove the reminder</button></li>}
      </ul>
      <form onSubmit={pickOwn}>
        <label>Another time<input type="datetime-local" min={toField(now)} value={own} onChange={e => setOwn(e.target.value)} required /></label>
        <button className="primary" disabled={busy || !own}>Set</button>
      </form>
      {busy && <p className="quiet pad" role="status">Saving…</p>}
      {!canRing && <p className="quiet pad">Notifications are off on this device, so here you’ll see it when you open achat.</p>}
    </div>
  )
}

import {useEffect, useState, type FormEvent} from 'react'
import {sidePanelItemsFacet} from '@/app/extensionPoints'
import {checkOnStart, currentState, turnOff, turnOn, type PushTestState} from './pushTestDevice'
import './pushTest.css'

const PushTest = () => {
  const [state, setState] = useState(currentState)
  const [label, setLabel] = useState(state.kind === 'on' ? state.label : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Nothing to say if this fails, usually because the phone is offline: the next start repeats it.
  useEffect(() => void checkOnStart().then(setState, () => {}), [])

  const run = (change: Promise<PushTestState>) => {
    setBusy(true)
    setError('')
    change.then(setState, e => setError((e as Error).message)).finally(() => setBusy(false))
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    run(turnOn(label))
  }

  if (state.kind === 'unsupported') return null
  const broken = state.kind === 'on' && !state.working
  return (
    <details className="push-test">
      <summary>Notification test{state.kind === 'on' && (broken ? ': stopped working' : ': on')}</summary>
      <p className="quiet">Sends this device a few test notifications a day for two weeks, to see if they can be relied on. It stores the name you give the device, the address your browser gives out for notifications, and when each one arrives.</p>
      {state.kind === 'needs-home-screen' && <p>Add achat to your home screen first (Share, then Add to Home Screen), and open it from there.</p>}
      {broken && <p role="status">This device stopped getting notifications. Turn them on again to keep testing.</p>}
      {(state.kind === 'off' || broken) && (
        <form onSubmit={submit}>
          <label>Device name<input value={label} onChange={e => setLabel(e.target.value)} placeholder="Kitchen iPhone" maxLength={40} required /></label>
          <button className="primary" disabled={busy}>{busy ? 'Turning on…' : 'Turn on'}</button>
        </form>
      )}
      {state.kind === 'on' && <button className="chip" disabled={busy} onClick={() => run(turnOff())}>Turn off</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  )
}

export const pushTestFeature = [sidePanelItemsFacet.of({id: 'push-test', Component: PushTest})]

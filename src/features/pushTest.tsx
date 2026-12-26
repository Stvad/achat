import {useState, useSyncExternalStore, type FormEvent} from 'react'
import {backgroundFacet, noticesFacet, settingsFacet} from '@/app/extensionPoints'
import {settingsHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {checkOnStart, currentState, turnOff, turnOn, type PushTestState} from './pushTestDevice'
import {useAttempt} from './useAttempt'
import './pushTest.css'

let state: PushTestState | null = null
const listeners = new Set<() => void>()
const read = () => (state ??= currentState())
const adopt = (next: PushTestState) => {
  state = next
  listeners.forEach(listener => listener())
}
const usePushTest = () => useSyncExternalStore(listener => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}, read)

/** The test counts on this at every start (docs/notification-test.md). */
const check = () => {
  // Nothing to say if this fails, usually because the phone is offline: the next start repeats it.
  checkOnStart().then(adopt, () => {})
  return () => {}
}

const hasStopped = (now: PushTestState) => now.kind === 'on' && !now.working

const Stopped = () => hasStopped(usePushTest()) && (
  <aside className="banner">
    <span>The notification test stopped on this device.</span>
    <a className="chip" href={settingsHref}>Settings</a>
  </aside>
)

const PushTest = () => {
  const now = usePushTest()
  const [label, setLabel] = useState(now.kind === 'on' ? now.label : '')
  const {busy, error, attempt} = useAttempt()
  const run = (change: () => Promise<PushTestState>) => void attempt(async () => adopt(await change()))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    run(() => turnOn(label))
  }

  if (now.kind === 'unsupported') return null
  const broken = hasStopped(now)
  return (
    <SettingsSection title="Notification test">
      <details className="push-test" open={broken}>
        <summary>{broken ? 'Stopped working' : now.kind === 'on' ? 'On' : 'Off'}</summary>
        <p className="quiet">Sends this device a few test notifications a day for two weeks, to see if they can be relied on. It stores the name you give the device, the address your browser gives out for notifications, and when each one arrives.</p>
        {now.kind === 'needs-home-screen' && <p>Add achat to your home screen first (Share, then Add to Home Screen), and open it from there.</p>}
        {broken && <p role="status">This device stopped getting notifications. Turn them on again to keep testing.</p>}
        {(now.kind === 'off' || broken) && (
          <form onSubmit={submit}>
            <label>Device name<input value={label} onChange={e => setLabel(e.target.value)} placeholder="Kitchen iPhone" maxLength={40} required /></label>
            <button className="primary" disabled={busy}>{busy ? 'Turning on…' : 'Turn on'}</button>
          </form>
        )}
        {now.kind === 'on' && <button className="secondary" disabled={busy} onClick={() => run(turnOff)}>Turn off</button>}
        {error && <p className="error" role="alert">{error}</p>}
      </details>
    </SettingsSection>
  )
}

export const pushTestFeature = [
  backgroundFacet.of({id: 'push-test', start: check}),
  noticesFacet.of({id: 'push-test-stopped', Component: Stopped}),
  settingsFacet.of({id: 'push-test', Component: PushTest}, {precedence: 1}), // temporary, so after the others
]

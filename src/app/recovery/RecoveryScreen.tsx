import {useState} from 'react'
import {createRecoveryKey, replaceRecoveryKey} from '@/engine/recovery'
import {Boundary} from '../Boundary'
import './recovery.css'
import {SaveKey} from './SaveKey'
import {StartOver} from './StartOver'
import {useAttempt, useRecovery, type Me} from './useRecovery'

const Offer = ({title, children, action, onAct}: {title: string; children: React.ReactNode; action: string; onAct: () => Promise<void>}) => {
  const {busy, error, attempt} = useAttempt()
  return (
    <div className="recovery">
      <h3>{title}</h3>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={() => void attempt(onAct)}>{busy ? 'One moment…' : action}</button>
    </div>
  )
}

const Steps = ({me}: {me: Me}) => {
  const state = useRecovery(me)
  /** Only here, so leaving this screen forgets it. The note in `unsavedKey.ts` then leads to a new one. */
  const [key, setKey] = useState<string | null>(null)
  const [startingOver, setStartingOver] = useState(false)
  const [saved, setSaved] = useState(false)
  const {engine, userId} = me

  const show = (made: string) => {
    setStartingOver(false)
    setSaved(false)
    setKey(made)
  }
  const replace = async () => show(await replaceRecoveryKey(engine, userId))

  if (key) return <SaveKey me={me} recoveryKey={key} onSaved={() => { setKey(null); setSaved(true) }} />
  if (startingOver) return <StartOver me={me} onKey={show} onBack={() => setStartingOver(false)} />
  const startOver = <button className="chip" onClick={() => setStartingOver(true)}>I’ve lost everything else</button>
  switch (state) {
    case null:
      return <p className="quiet pad">Looking at your account…</p>
    case 'new':
    case 'unfinished':
      return (
        <Offer title="Don’t lose your messages" action="Make my recovery key" onAct={async () => show(await createRecoveryKey(engine, userId))}>
          <p>Only your devices can read your encrypted messages. If you lose this one, a recovery key is the only way to get them back.</p>
          {state === 'unfinished' && <details><summary>It doesn’t work</summary>{startOver}</details>}
        </Offer>
      )
    case 'unsaved':
      return (
        <Offer title="Your recovery key isn’t saved yet" action="Make a new one" onAct={replace}>
          <p>achat can’t show the last one again. Make a new one, and save it this time. The old one stops working.</p>
        </Offer>
      )
    case 'ready':
      return saved
        ? <div className="recovery"><h3>You’re all set</h3><p>With this key you can read your messages on any new device.</p><a className="primary" href="#/">Done</a></div>
        : (
          <Offer title="Recovery is on" action="Make a new recovery key" onAct={replace}>
            <p>Your recovery key opens your encrypted messages on a new device. If you can’t find it, make a new one here. The old one stops working.</p>
          </Offer>
        )
    case 'locked':
      return (
        <div className="recovery">
          <h3>Can’t find your recovery key?</h3>
          <p>If you’re still signed in on another phone or computer, make a new key there. In achat it’s under “Recovery”.</p>
          {startOver}
        </div>
      )
    case 'stranded':
      return (
        <div className="recovery">
          <h3>Your keys aren’t here</h3>
          <p>Your account has encryption keys, but not on this device, and there’s no recovery key for them. If you’re signed in with another app, such as Element, set up recovery there. Then achat asks for that key.</p>
          {startOver}
        </div>
      )
  }
}

/** Not in `screensFacet`: no feature may see a recovery key. */
export const RecoveryScreen = (me: Me) => (
  <section className="panel screen" aria-label="Recovery">
    <header className="bar">
      <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
      <h2>Recovery</h2>
    </header>
    <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}><Steps me={me} /></Boundary>
  </section>
)

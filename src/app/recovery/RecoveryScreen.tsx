import {useState} from 'react'
import {createRecoveryKey, replaceRecoveryKey, type Me} from '@/engine/recovery'
import {Boundary} from '../Boundary'
import {useChat, useStayOpen} from '../context'
import {roomListHref} from '../route'
import {ScreenFrame} from '../ScreenView'
import './recovery.css'
import {SaveKey} from './SaveKey'
import {StartOver} from './StartOver'
import {UnlockForm} from './UnlockForm'
import {UnlockWays} from './UnlockWays'
import {useAttempt, useHeld, useLacksReminderKey, useRecovery} from './useRecovery'

/** A new key can't open what this device can't, so making one gives up the reminders. */
const ReminderWarning = ({me}: {me: Me}) =>
  useLacksReminderKey(me) && <p>Do you use reminders? They still need the old key. Enter it in Settings first, or they’re lost.</p>

const Steps = ({me}: {me: Me}) => {
  /** While keys are being made, the account can look as if its keys were lost. Starting over must not
   *  be offered then, so the screen stays as it was. */
  const [state, hold] = useHeld(useRecovery(me))
  const chat = useChat()
  /** What the person is doing, whatever the state. A key is only here, so leaving this screen forgets
   *  it. The note in `unsavedKey.ts` then leads to a new one. */
  const [doing, setDoing] = useState<{key: string} | 'starting-over' | 'done' | null>(null)
  // Here rather than with the button, because what goes wrong can change the state and so the screen.
  const {busy, error, attempt} = useAttempt()

  useStayOpen(busy || (doing !== null && doing !== 'done')) // a key on the screen would be lost

  const show = (key: string) => setDoing({key})
  const saved = () => {
    setDoing('done')
    // The keys are now known to be the account's, so what they can't open is lost.
    chat.reminders.dropUnreadable().catch(e => console.warn('Unreadable reminders are still there', e))
    chat.ownExtensions.dropUnreadable().catch(e => console.warn('Unreadable extensions are still there', e))
  }
  const make = (how: typeof createRecoveryKey, label: string) => (
    <button className="primary" disabled={busy} onClick={() => {
      hold(true)
      void attempt(async () => show(await how(me))).then(() => hold(false))
    }}>{busy ? 'One moment…' : label}</button>
  )
  const startOver = <button className="chip" onClick={() => setDoing('starting-over')}>I can’t get my keys back</button>
  // Making a key can fail for good, and then this must not be the end of the way.
  const problem = error && <><p className="error" role="alert">{error}</p>{state !== 'locked' && state !== 'unopened' && state !== 'stranded' && startOver}</>

  if (doing === 'starting-over') return <StartOver me={me} onKey={show} onBack={() => setDoing(null)} />
  if (doing === 'done')
    return <div className="recovery"><h3>You’re all set</h3><p>With this key you can read your messages on any new device.</p><a className="primary" href={roomListHref}>Done</a></div>
  if (doing) return <SaveKey me={me} recoveryKey={doing.key} onSaved={saved} />
  switch (state) {
    case null:
      return <p className="quiet pad">Looking at your account… This needs a connection.</p>
    case 'new':
    case 'unfinished':
      return (
        <div className="recovery">
          <h3>Don’t lose your messages</h3>
          <p>Only your devices can read your encrypted messages. If you lose this one, a recovery key is the only way to get them back.</p>
          {problem}
          {make(createRecoveryKey, 'Make my recovery key')}
        </div>
      )
    case 'unsaved':
      return (
        <div className="recovery">
          <h3>Your recovery key isn’t saved yet</h3>
          <p>achat can’t show the last one again. Make a new one, and save it this time. The old one stops working.</p>
          <ReminderWarning me={me} />
          {problem}
          {make(replaceRecoveryKey, 'Make a new one')}
        </div>
      )
    case 'ready':
      return (
        <div className="recovery">
          <h3>Recovery is on</h3>
          <p>Your recovery key opens your encrypted messages on a new device. It was shown once, when it was made, here or in another app such as Element.</p>
          <p>Can’t find it? Make a new one here. You lose no messages by that. Only the old key stops working.</p>
          <ReminderWarning me={me} />
          {problem}
          {make(replaceRecoveryKey, 'Make a new recovery key')}
        </div>
      )
    case 'locked':
    case 'unopened':
      return (
        <div className="recovery">
          <h3>Enter your recovery key</h3>
          {state === 'unopened' && <p>New messages work here, but this device isn’t connected to the backup of your messages. Older ones may stay locked, and new ones may be lost with this device. If you’ve just compared emoji, first close achat and open it again.</p>}
          {problem}
          <UnlockForm me={me} className="recovery-form" onHold={hold} />
          <h3>Can’t find it?</h3>
          <p>{state === 'unopened'
            ? 'If another phone or computer has recovery on, make a new key there and enter it here. In achat, Settings says so under “Recovery”.'
            : 'If you’re still signed in on another phone or computer, use that. You can also make a new key there. In achat it’s under “Recovery”.'}</p>
          <UnlockWays />
          {startOver}
        </div>
      )
    case 'stranded':
      return (
        <div className="recovery">
          <h3>Your keys aren’t here</h3>
          {problem}
          <p>Your account has encryption keys, but not on this device, and there’s no recovery key for them. If you’re signed in with another app, such as Element, set up recovery there. Then achat asks for that key. If not, start over with new ones.</p>
          <UnlockWays />
          {startOver}
        </div>
      )
  }
}

/** Not in `screensFacet`: no feature may see a recovery key. */
export const RecoveryScreen = ({me}: {me: Me}) => (
  <ScreenFrame title="Recovery">
    <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}><Steps me={me} /></Boundary>
  </ScreenFrame>
)

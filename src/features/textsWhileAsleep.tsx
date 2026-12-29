// On trial, and off unless somebody turns it on for this device (docs/decisions/0025-fetching-keys-while-closed.md).
// If it goes well, take out this file with its test, its line in messageNotifications.tsx, its step in the browser test missing-texts, and
// `isOnTrial` in public/sw.js. Then it's on for everybody.
// If not, take out these, and with them `openText` and `besideEngine` in public/sw.js, `besideEngine` in public/sw/fetchKey.js and
// public/sw/login.js, `isUsedByEngine` there, and src/engine/usedLogin.ts with its test and its place in worker.ts.
import {useEffect, useState} from 'react'
import {openKept} from './messagePush'
import {useAttempt} from './useAttempt'

/** As in public/sw.js. It goes with the rest once somebody signs out or turns notifications off. */
const PATH = '/texts-while-asleep'

const read = async (): Promise<boolean> => ((await (await (await openKept()).match(PATH))?.json()) as {on?: unknown} | undefined)?.on === true
const choose = async (on: boolean) => {
  const kept = await openKept()
  if (on) await kept.put(PATH, Response.json({on}))
  else await kept.delete(PATH)
}

/** Where a notification can't change without being shown to everyone again, a text can't follow (public/sw.js). */
const canFollow = () => typeof Notification !== 'undefined' && 'renotify' in Notification.prototype

export const TextsWhileAsleep = () => {
  const [on, setOn] = useState<boolean>()
  const {busy, error, attempt} = useAttempt()
  useEffect(() => { read().then(setOn, () => setOn(false)) }, [])
  if (on === undefined || !canFollow()) return null
  return (
    <fieldset className="notification-choices" disabled={busy}>
      <legend>On trial</legend>
      <label>
        <input type="checkbox" checked={on} onChange={() => void attempt(async () => { await choose(!on); setOn(!on) })} />
        Get more texts while achat sleeps in the background
      </label>
      <p className="quiet">
        When the phone puts achat to sleep, notifications often say only “New message”. This can bring the text in the first minutes after that.
        For it, achat’s notifications use your login while achat has it, too. If that goes wrong, this device can be signed out, and you have to
        sign in again. No keys are lost by that.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset>
  )
}

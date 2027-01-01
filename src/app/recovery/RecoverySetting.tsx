import {useState} from 'react'
import type {Me} from '@/engine/recovery'
import {recoveryHref} from '../route'
import {SettingsSection} from '../SettingsSection'
import {useStill} from '../still'
import {UnlockForm} from './UnlockForm'
import {useLacksReminderKey, useRecovery, type RecoveryState} from './useRecovery'

const SAYS: Record<RecoveryState, [text: string, action: string]> = {
  ready: ['Recovery is on.', 'Manage'],
  unsaved: ['Your recovery key isn’t saved yet.', 'Fix'],
  new: ['Recovery is off.', 'Set up'],
  unfinished: ['Recovery is off.', 'Set up'],
  locked: ['This device needs your recovery key.', 'Lost it?'],
  unopened: ['This device isn’t connected to the backup of your messages.', 'What to do'],
  stranded: ['Recovery is off.', 'What to do'],
}

const ReminderKey = ({me}: {me: Me}) => {
  const [open, setOpen] = useState(false)
  if (!useStill(useLacksReminderKey(me))) return null
  if (open) return (
    <>
      <UnlockForm me={me} className="recovery-form" />
      <p className="quiet">If achat still asks after that, this key doesn’t open your reminders. Make a new one in achat on a device that shows them, and enter that here. If no device shows them any more, make it here. The old reminders are lost then.</p>
    </>
  )
  return (
    <>
      <p>For reminders, this device needs your recovery key once.</p>
      <button className="secondary" onClick={() => setOpen(true)}>Enter recovery key</button>
    </>
  )
}

/** Whether recovery is on, and the way to change that. */
export const RecoverySetting = ({me}: {me: Me}) => {
  const state = useStill(useRecovery(me))
  if (!state) return null
  const [text, action] = SAYS[state]
  return (
    <SettingsSection title="Recovery">
      <p>{text}</p>
      <a className="secondary" href={recoveryHref}>{action}</a>
      <ReminderKey me={me} />
    </SettingsSection>
  )
}

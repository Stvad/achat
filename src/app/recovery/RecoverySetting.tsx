import type {Me} from '@/engine/recovery'
import {recoveryHref} from '../route'
import {SettingsSection} from '../SettingsSection'
import {useRecovery, type RecoveryState} from './useRecovery'

const SAYS: Record<RecoveryState, [text: string, action: string]> = {
  ready: ['Recovery is on.', 'Manage'],
  unsaved: ['Your recovery key isn’t saved yet.', 'Fix'],
  new: ['Recovery is off.', 'Set up'],
  unfinished: ['Recovery is off.', 'Set up'],
  locked: ['This device needs your recovery key.', 'Lost it?'],
  stranded: ['Recovery is off.', 'What to do'],
}

/** Whether recovery is on, and the way to change that. */
export const RecoverySetting = ({me}: {me: Me}) => {
  const state = useRecovery(me)
  if (!state) return null
  const [text, action] = SAYS[state]
  return (
    <SettingsSection title="Recovery">
      <p>{text}</p>
      <a className="secondary" href={recoveryHref}>{action}</a>
    </SettingsSection>
  )
}

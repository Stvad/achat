import {useSyncExternalStore} from 'react'
import {useStill} from '@/app/context'
import {noticesFacet, settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import {answerInstall, install, isInstallAnswered, subscribeToInstalling, wayToInstall} from './installOffer'
import {messagePushState, subscribeToState} from './messagePush'
import {useAttempt} from './useAttempt'

const useInstalling = () => {
  const way = useStill(useSyncExternalStore(subscribeToInstalling, wayToInstall))
  const {busy, error, attempt} = useAttempt()
  return {way, busy, error, start: () => void attempt(install)}
}

const BY_HAND = 'To install achat, tap Share, then Add to Home Screen, and open it from there. Only then can it notify you about new messages.'

const Line = () => {
  const {way, busy, error, start} = useInstalling()
  const isAnswered = useSyncExternalStore(subscribeToInstalling, isInstallAnswered)
  const push = useStill(useSyncExternalStore(subscribeToState, messagePushState))
  const asksAboutNotifications = push.kind === 'off' && !push.asked // one question at a time
  if (!way || isAnswered || asksAboutNotifications) return null
  return (
    <aside className="banner">
      <span>{way === 'by-hand' ? BY_HAND : 'Install achat? Then it opens from its own icon, like other apps.'}</span>
      <span className="choices">
        <button className="chip" onClick={answerInstall}>{way === 'by-hand' ? 'OK' : 'Not now'}</button>
        {way === 'ask' && <button className="primary" disabled={busy} onClick={start}>Install</button>}
      </span>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}

const Setting = () => {
  const {way, busy, error, start} = useInstalling()
  if (!way) return null
  return (
    <SettingsSection title="Install achat">
      <p>{way === 'by-hand' ? BY_HAND : 'It then opens from its own icon, like other apps.'}</p>
      {way === 'ask' && <button className="secondary" disabled={busy} onClick={start}>Install</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </SettingsSection>
  )
}

export const installFeature = [
  noticesFacet.of({id: 'install', Component: Line}),
  settingsFacet.of({id: 'install', Component: Setting}),
]

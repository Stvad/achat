import {useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import {backgroundFacet, noticesFacet, settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {
  clearReadNotifications, declineMessagePush, messagePushState, rememberRoomNames, renewMessagePush, subscribeToState,
  turnOffMessagePush, turnOnMessagePush,
} from './messagePush'
import {useAttempt} from './useAttempt'

/** Names the rooms for the service worker, and takes down notifications for what has been read. */
const followRooms = (chat: ChatApi): (() => void) => {
  let done: readonly RoomSummary[] | null = null
  const follow = () => {
    // A list that is still loading, or without what's new in threads, would clear every name and notification.
    if (!chat.ready() || !chat.threads.settled() || messagePushState().kind !== 'on' || chat.rooms() === done) return
    done = chat.rooms()
    rememberRoomNames(done).catch(e => console.warn('Room names not saved for notifications', e))
    clearReadNotifications(done).catch(e => console.warn('Old notifications not cleared', e))
  }
  follow()
  const endings = [chat.subscribe(follow), subscribeToState(follow)]
  return () => endings.forEach(end => end())
}

const renew = ({notifications}: ChatApi) => {
  void renewMessagePush(notifications)
  return () => {}
}

const useMessagePush = () => {
  const {notifications} = useChat()
  const state = useSyncExternalStore(subscribeToState, messagePushState)
  const {busy, error, attempt} = useAttempt()
  return {
    state, busy, error,
    turnOn: () => void attempt(() => turnOnMessagePush(notifications)),
    turnOff: () => void attempt(() => turnOffMessagePush(notifications)),
  }
}

const TEXT = {
  on: 'Notifications are on.',
  off: 'Notifications are off.',
  blocked: 'Notifications are blocked for achat. Allow them in the phone’s settings, then turn them on again here.',
  broken: 'Notifications stopped working on this device.',
  'needs-home-screen': 'To get notifications, add achat to your home screen (Share, then Add to Home Screen) and open it from there.',
}

/** Asks once, and says when they stopped, each until it's answered. */
const Notice = () => {
  const {state, busy, error, turnOn, turnOff} = useMessagePush()
  const {kind} = state
  if (kind === 'unsupported' || kind === 'on' || ('asked' in state && state.asked)) return null
  return (
    <aside className="banner">
      <span>{kind === 'off' ? 'Get notified about new messages on this device?' : TEXT[kind]}</span>
      <span className="choices">
        {'asked' in state ? <button className="chip" onClick={declineMessagePush}>{kind === 'off' ? 'Not now' : 'OK'}</button>
          : <button className="chip" disabled={busy} onClick={turnOff}>Turn off</button>}
        {kind !== 'needs-home-screen' && <button className="primary" disabled={busy} onClick={turnOn}>{busy ? 'One moment…' : 'Turn on'}</button>}
      </span>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}

const Notifications = () => {
  const {state: {kind}, busy, error, turnOn, turnOff} = useMessagePush()
  if (kind === 'unsupported') return null
  return (
    <SettingsSection title="Notifications">
      <p>{TEXT[kind]}</p>
      {busy ? <p role="status">One moment…</p> : kind !== 'needs-home-screen' && (
        <span className="choices">
          {kind !== 'on' && <button className="secondary" onClick={turnOn}>Turn on</button>}
          {kind !== 'off' && <button className="secondary" onClick={turnOff}>Turn off</button>}
        </span>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </SettingsSection>
  )
}

export const messageNotificationsFeature = [
  backgroundFacet.of({id: 'renew-notifications', start: renew}),
  backgroundFacet.of({id: 'notifications-follow-rooms', start: followRooms}),
  noticesFacet.of({id: 'ask-for-notifications', Component: Notice}),
  settingsFacet.of({id: 'notifications', Component: Notifications}),
]

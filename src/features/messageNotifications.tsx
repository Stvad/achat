import {useEffect, useState, useSyncExternalStore} from 'react'
import {useChat, useChatData} from '@/app/context'
import {noticesFacet, sidePanelItemsFacet} from '@/app/extensionPoints'
import {
  clearReadNotifications, declineMessagePush, keepMessagePushWorking, messagePushState, rememberRoomNames, subscribeToState,
  turnOffMessagePush, turnOnMessagePush,
} from './messagePush'

const useMessagePush = () => {
  const {notifications} = useChat()
  const state = useSyncExternalStore(subscribeToState, messagePushState)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = (change: Promise<void>) => {
    setBusy(true)
    setError('')
    change.catch(e => setError((e as Error).message)).finally(() => setBusy(false))
  }
  return {state, busy, error, turnOn: () => run(turnOnMessagePush(notifications)), turnOff: () => run(turnOffMessagePush(notifications))}
}

const Ask = () => {
  const {state, busy, error, turnOn} = useMessagePush()
  if (state.kind !== 'off' || state.asked) return null
  return (
    <aside className="banner">
      <span>Get notified about new messages on this device?</span>
      <span className="choices">
        <button className="chip" onClick={declineMessagePush}>Not now</button>
        <button className="primary" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on'}</button>
      </span>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}

const TEXT = {
  on: 'Notifications are on.',
  off: 'Notifications are off.',
  blocked: 'Notifications are blocked for achat. Allow them in the phone’s settings.',
  broken: 'Notifications stopped working on this device.',
  'needs-home-screen': 'To get notifications, add achat to your home screen (Share, then Add to Home Screen) and open it from there.',
}

const Status = () => {
  const chat = useChat()
  const {state, busy, error, turnOn, turnOff} = useMessagePush()
  const rooms = useChatData(c => (c.ready() ? c.rooms() : null), [])
  useEffect(() => keepMessagePushWorking(chat.notifications), [chat])
  useEffect(() => {
    // An empty list that is still loading would clear every name and notification.
    if (!rooms || messagePushState().kind !== 'on') return
    rememberRoomNames(rooms).catch(e => console.warn('Room names not saved for notifications', e))
    clearReadNotifications(rooms).catch(e => console.warn('Old notifications not cleared', e))
  }, [rooms, state])

  if (state.kind === 'unsupported' || (state.kind === 'off' && !state.asked)) return null // `Ask` covers the second
  return (
    <div className="setting">
      <span>{TEXT[state.kind]}</span>
      {state.kind === 'on' && <button className="chip" disabled={busy} onClick={turnOff}>Turn off</button>}
      {(state.kind === 'off' || state.kind === 'broken') && <button className="chip" disabled={busy} onClick={turnOn}>Turn on</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export const messageNotificationsFeature = [
  noticesFacet.of({id: 'ask-for-notifications', Component: Ask}),
  sidePanelItemsFacet.of({id: 'notifications', Component: Status}),
]

// Notifications about reactions to one's own messages. The homeserver decides about those for the whole account (src/chat/reactionRule.ts).
import type {BackgroundWork} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {useChat, useChatData} from '@/app/context'
import {messagePushState, subscribeToState, turnOffMessagePush} from './messagePush'
import {PushFailure} from './PushFailure'
import {useAttempt} from './useAttempt'

/** Sets them up for as long as this device has notifications on, once each time that achat runs. */
export const keepReactionNotifications: BackgroundWork['start'] = chat => {
  let isDone = false
  const check = () => {
    if (messagePushState().kind !== 'on') isDone = false
    else if (!isDone) {
      isDone = true
      chat.reactionNotifications.keep().catch(error => {
        isDone = false
        console.warn('Whether reactions notify couldn’t be settled', error)
      })
    }
  }
  check()
  const stopFollowing = subscribeToState(check)
  addEventListener('online', check)
  return () => {
    stopFollowing()
    removeEventListener('online', check)
  }
}

/** Turns notifications off on this device, and those about reactions for the account if no other device wants any. */
export const turnOffNotifications = async ({notifications, reactionNotifications}: Pick<ChatApi, 'notifications' | 'reactionNotifications'>): Promise<void> => {
  await turnOffMessagePush(notifications)
  try {
    if (!(await notifications.registeredKeys()).length) await reactionNotifications.leave()
  } catch (error) {
    console.warn('Reactions may still notify in other apps', error)
  }
}

/** Also there while this device has notifications off, if they're on for the account. */
export const AboutReactions = () => {
  const {reactionNotifications} = useChat()
  const isOn = useChatData(chat => chat.reactionNotifications.isOn(), [])
  const isBlocked = useChatData(chat => chat.reactionNotifications.isBlocked(), [])
  const {busy, failure, attempt} = useAttempt()
  if (!isOn && messagePushState().kind !== 'on') return null
  return (
    <div className="reaction-notifications">
      <label className="switch"><input type="checkbox" checked={isOn ?? false} disabled={busy || (isOn !== true && isBlocked) || isOn === null} onChange={({target: {checked}}) => void attempt(() => reactionNotifications.set(checked))} />
        Reactions to your messages</label>
      <p className="quiet">{isBlocked && !isOn ? 'Not possible yet, because this account has its own notification rules from another app, and this could change what they do.'
        : 'On all your devices, and in other apps with this account, such as Element. Only for reactions sent with achat.'}</p>
      <PushFailure failure={failure} />
    </div>
  )
}

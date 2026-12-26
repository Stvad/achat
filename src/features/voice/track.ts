import type {ChatApi, Message} from '@/chat/api'
import type {Track} from './player'

/** What the shell warns about, such as a message the server could have forged, is only played by
 *  tapping it: the warning stands beside it, and it may be out of sight when its turn comes. */
const needsLooking = ({trustIssue}: Message) => trustIssue !== null && trustIssue.level !== 'sign'

/** Your own aren't news, so they neither get played after another nor lead on to one. */
export const nextVoice = (messages: readonly Message[], after: Message): Message | null => {
  const from = messages.findIndex(({id}) => id === after.id)
  if (from < 0 || after.mine || !after.attachment?.voice) return null
  const next = messages.slice(from + 1).find(message => message.attachment?.voice && !message.mine && message.status === 'sent')
  return next && !needsLooking(next) ? next : null
}

export const trackOf = (chat: ChatApi, message: Message): Track => ({
  id: message.id,
  title: message.attachment?.voice ? message.senderName : message.body,
  roomId: message.roomId,
  load: () => chat.media(message),
  next: () => {
    const next = nextVoice(chat.messages(message.roomId), message)
    return next && trackOf(chat, next)
  },
})

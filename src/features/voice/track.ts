import type {ChatApi, Message} from '@/chat/api'
import type {Track} from './player'

/** A message with a warning, such as one the server could have forged, may be out of sight when its
 *  turn comes, so it waits for a tap. Unless the one just played had the same warning about the same
 *  person: whoever tapped that has seen it. */
const needsLooking = ({trustIssue, senderId}: Message, played: Message) =>
  trustIssue !== null && trustIssue.level !== 'sign' && !(senderId === played.senderId && trustIssue.text === played.trustIssue?.text)

/** Your own aren't news, so they neither get played after another nor lead on to one. */
export const nextVoice = (messages: readonly Message[], after: Message): Message | null => {
  const from = messages.findIndex(({id}) => id === after.id)
  if (from < 0 || after.mine || !after.attachment?.voice) return null
  const next = messages.slice(from + 1).find(message => message.attachment?.voice && !message.mine && message.status === 'sent')
  return next && !needsLooking(next, after) ? next : null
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

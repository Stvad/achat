import type {ChatApi, Message} from '@/chat/api'
import type {Track} from './player'

/** Your own aren't news, so they neither get played after another nor lead on to one. */
export const nextVoice = (messages: readonly Message[], after: Message): Message | null => {
  const from = messages.findIndex(({id}) => id === after.id)
  if (from < 0 || after.mine || !after.attachment?.voice) return null
  return messages.slice(from + 1).find(message => message.attachment?.voice && !message.mine && message.status === 'sent') ?? null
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

import type {ChatApi, Message} from '@/chat/api'
import type {Player, Track} from './player'

/** A message with a warning, such as one the server could have forged, may be out of sight when its
 *  turn comes, so it waits for a tap. Unless the one just played had the same warning about the same
 *  person: whoever tapped that has seen it. */
const needsLooking = ({trustIssue, senderId}: Message, played: Message) =>
  trustIssue !== null && trustIssue.level !== 'sign' && !(senderId === played.senderId && trustIssue.text === played.trustIssue?.text)

/** `Message.id` is a count that starts again in every room. */
export const trackId = ({roomId, eventId, id}: Message) => `${roomId} ${eventId ?? id}`

/** Your own aren't news, so they neither get played after another nor lead on to one. */
export const nextVoice = (messages: readonly Message[], after: Message): Message | null => {
  const from = messages.findIndex(message => trackId(message) === trackId(after))
  if (from < 0 || after.mine || !after.attachment?.voice) return null
  const next = messages.slice(from + 1).find(message => message.attachment?.voice && !message.mine && message.status === 'sent')
  return next && !needsLooking(next, after) ? next : null
}

/** Your own message has another id once the server has it. */
export const renameOnceSent = (chat: ChatApi, message: Message, player: Pick<Player, 'rename'>) => {
  const look = () => {
    const now = chat.messages(message.roomId).find(({id}) => id === message.id)
    if (now?.eventId === null) return
    leave()
    if (now) player.rename(trackId(message), trackId(now))
  }
  const leave = chat.subscribe(look)
  look()
}

const MOVED_MS = 3000
/** While your own message is sent, the engine moves its file, and says where to a moment later. */
const soundOf = (chat: ChatApi, message: Message): Promise<Blob> => chat.media(message).catch(async error => {
  if (message.eventId !== null) throw error
  const moved = await new Promise<Message | null>(resolve => {
    const look = () => {
      const now = chat.messages(message.roomId).find(({id}) => id === message.id)
      if (now && now.content.source !== message.content.source) end(now)
    }
    const end = (found: Message | null) => {
      clearTimeout(timer)
      leave()
      resolve(found)
    }
    const timer = setTimeout(() => end(null), MOVED_MS)
    const leave = chat.subscribe(look)
    look()
  })
  if (!moved) throw error
  return chat.media(moved)
})

export const trackOf = (chat: ChatApi, message: Message): Track => ({
  id: trackId(message),
  title: message.attachment?.voice ? message.senderName : message.body,
  roomId: message.roomId,
  threadId: message.threadId,
  load: () => soundOf(chat, message),
  next: () => {
    const next = nextVoice(chat.messages(message.roomId), message)
    return next && trackOf(chat, next)
  },
})

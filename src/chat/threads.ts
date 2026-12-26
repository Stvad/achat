import type {ChatApi} from './api'
import {placeOf} from './timeline'

/** Which of a room's threads something is about. Null for the room itself. */
export type ThreadIn = (roomId: string) => string | null
export const NO_THREAD: ThreadIn = () => null

/** What differs between a room and one of its threads. */
type View = Pick<ChatApi, 'messages' | 'history' | 'reading'>

export const createThreads = (chat: Omit<ChatApi, 'threads'>, viewOf: (threadIn: ThreadIn) => View): ChatApi['threads'] => {
  const known = new Map<string, ChatApi>()
  const limitedTo = (only: string, threadId: string): ChatApi => {
    const threadIn: ThreadIn = roomId => (roomId === only ? threadId : null)
    const into = <Outgoing extends {threadId?: string | null}>(roomId: string, outgoing: Outgoing): Outgoing => ({...outgoing, threadId: threadIn(roomId) ?? outgoing.threadId})
    return {
      ...chat,
      ...viewOf(threadIn),
      threads: {...threads, here: threadId},
      sendText: (roomId, text) => chat.sendText(roomId, into(roomId, text)),
      places: {...chat.places, send: (roomId, place) => chat.places.send(roomId, into(roomId, place))},
      attachments: {...chat.attachments, send: (roomId, attachment) => chat.attachments.send(roomId, into(roomId, attachment))},
    }
  }
  const threads: ChatApi['threads'] = {
    here: null,
    in: (roomId, threadId) => {
      const place = placeOf(roomId, threadId)
      const limited = known.get(place) ?? limitedTo(roomId, threadId)
      known.set(place, limited)
      return limited
    },
  }
  return threads
}

import type {ChatApi} from './api'
import {placeOf} from './timeline'

type Whole = Omit<ChatApi, 'threads'>
/** What differs between a room and one of its threads. */
type View = Pick<ChatApi, 'messages' | 'history'> & {reading: Pick<ChatApi['reading'], 'firstUnread' | 'markRead'>}

export const createThreads = (chat: Whole, viewOf: (threadId: string) => View): ChatApi['threads'] => {
  const known = new Map<string, ChatApi>()

  const limitedTo = (roomId: string, threadId: string): ChatApi => {
    const view = viewOf(threadId)
    const pick = <Of,>(id: string, inThread: Of, elsewhere: Of): Of => (id === roomId ? inThread : elsewhere)
    return {
      ...chat,
      threads: {...threads, here: threadId},
      messages: id => pick(id, view, chat).messages(id),
      history: {
        hasOlder: id => pick(id, view, chat).history.hasOlder(id),
        loadOlder: id => pick(id, view, chat).history.loadOlder(id),
        loadBackTo: (id, eventId) => pick(id, view, chat).history.loadBackTo(id, eventId),
      },
      reading: {
        ...chat.reading,
        firstUnread: id => pick(id, view, chat).reading.firstUnread(id),
        markRead: (id, upTo) => pick(id, view, chat).reading.markRead(id, upTo),
      },
      sendText: (id, text) => chat.sendText(id, pick(id, {threadId, ...text}, text)),
      attachments: {...chat.attachments, send: (id, attachment) => chat.attachments.send(id, pick(id, {threadId, ...attachment}, attachment))},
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

import {actionsFacet} from '@/app/extensionPoints'
import {readRoute, roomListHref} from '@/app/route'

export const unreadFromFeature = [
  actionsFacet.of({
    about: 'message', id: 'unread-from', after: 'remind', searchWords: 'new later', label: 'Mark as unread from here', keys: 'u',
    // A thread has no such mark.
    applies: ({message: {eventId, status, threadId, kind}}) => eventId !== null && status === 'sent' && threadId === null && kind !== 'deleted',
    run: async ({message: {roomId, eventId}, chat, open}) => {
      await chat.marks.unread(roomId, eventId!)
      // In a conversation that stays open, the next message or scroll would mark all of it as read again.
      if (readRoute(location.hash).roomId === roomId) open(roomListHref)
    },
  }),
]

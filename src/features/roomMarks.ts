import {hasNews, notifies} from '@/app/arrangeRooms'
import {ask} from '@/app/ask'
import {actionsFacet, roomFiltersFacet, type RoomAction} from '@/app/extensionPoints'
import type {ChatApi, RoomSummary} from '@/chat/api'

/** Something to mark as read, also in a group that's off. */
const canBeRead = (room: RoomSummary) => notifies(room) || room.quietNews
const markAllRead = async (roomId: string, {reading, threads}: ChatApi) => {
  await Promise.all([reading.markRead(roomId), threads.markAllRead(roomId)])
}
const isJoined = (room: RoomSummary) => !room.invited
const applies: RoomAction['applies'] = ({room}) => isJoined(room)

export const roomMarksFeature = [
  actionsFacet.of({
    fixed: true, about: 'app', id: 'mark-all-read', label: 'Mark every conversation as read', group: 'Reading', keys: 'Shift+Escape',
    run: async ({chat}) => {
      const unread = chat.rooms().filter(room => isJoined(room) && canBeRead(room))
      if (!unread.length || !(await ask({title: unread.length === 1 ? `Mark “${unread[0].name}” as read?` : `Mark ${unread.length} conversations as read?`, yes: 'Mark as read'}))) return
      /** What came while the question was open stays unread. */
      const isAsBefore = ({id, unread, lastActivity}: RoomSummary) => {
        const now = chat.room(id)
        return now?.unread === unread && now.lastActivity === lastActivity
      }
      const seen = unread.filter(isAsBefore)
      if (!seen.length) throw new Error('Something new came meanwhile, so it stays unread.')
      await Promise.all(seen.map(room => markAllRead(room.id, chat)))
    },
  }),
  roomFiltersFacet.of({
    id: 'kinds',
    choices: () => [
      {id: 'unread', label: 'Unread', matches: hasNews, isLast: room => !room.invited && !notifies(room)},
      {id: 'people', label: 'People', matches: room => room.direct},
      {id: 'groups', label: 'Groups', matches: room => !room.direct},
    ],
  }),
  actionsFacet.of({
    about: 'room', id: 'unread', label: ({room}) => (canBeRead(room) ? 'Mark as read' : 'Mark as unread'), applies,
    run: ({room, chat}) => (canBeRead(room) ? markAllRead(room.id, chat) : chat.marks.unread(room.id)),
  }),
  actionsFacet.of({
    about: 'room', id: 'favourite', searchWords: 'favorite star', label: ({room}) => (room.favourite ? 'Remove from favourites' : 'Add to favourites'), applies,
    run: ({room, chat}) => chat.marks.favourite(room.id, !room.favourite),
  }),
  actionsFacet.of({
    about: 'room', id: 'mute', searchWords: 'mute unmute silence', label: ({room}) => (room.notify === 'none' ? 'Turn notifications on' : 'Turn notifications off'), applies,
    run: ({room, chat}) => chat.marks.notify(room.id, room.notify === 'none' ? 'on' : 'none'),
  }),
  actionsFacet.of({
    about: 'room', id: 'low-priority', label: ({room}) => (room.lowPriority ? 'Move out of low priority' : 'Move to low priority'), applies,
    run: ({room, chat}) => chat.marks.lowPriority(room.id, !room.lowPriority),
  }),
]

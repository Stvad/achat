import {roomFiltersFacet, roomMenuFacet, mainShortcutsFacet} from '@/app/extensionPoints'
import type {ChatApi, RoomSummary} from '@/chat/api'

const isUnread = (room: RoomSummary) => room.unread > 0 || room.markedUnread
const hasNews = (room: RoomSummary) => isUnread(room) || room.quietNews
const markAllRead = async (roomId: string, {reading, threads}: ChatApi) => {
  await Promise.all([reading.markRead(roomId), threads.markAllRead(roomId)])
}
const isJoined = (room: RoomSummary) => !room.invited

export const roomMarksFeature = [
  mainShortcutsFacet.of({
    id: 'mark-all-read', label: 'Mark every conversation as read', group: 'Reading', keys: 'Shift+Escape',
    run: async ({wholeChat}) => {
      const unread = wholeChat.rooms().filter(room => isJoined(room) && hasNews(room))
      if (!unread.length || !confirm(unread.length === 1 ? `Mark “${unread[0].name}” as read?` : `Mark ${unread.length} conversations as read?`)) return
      await Promise.all(unread.map(room => markAllRead(room.id, wholeChat)))
    },
  }),
  roomFiltersFacet.of({
    id: 'kinds',
    choices: () => [
      {id: 'unread', label: 'Unread', matches: room => isUnread(room) || room.invited},
      {id: 'people', label: 'People', matches: room => room.direct},
      {id: 'groups', label: 'Groups', matches: room => !room.direct},
    ],
  }),
  roomMenuFacet.of({
    id: 'unread', label: room => (hasNews(room) ? 'Mark as read' : 'Mark as unread'), applies: isJoined,
    run: (room, {chat}) => (hasNews(room) ? markAllRead(room.id, chat) : chat.marks.unread(room.id)),
  }),
  roomMenuFacet.of({
    id: 'favourite', label: room => (room.favourite ? 'Remove from favourites' : 'Add to favourites'), applies: isJoined,
    run: (room, {chat}) => chat.marks.favourite(room.id, !room.favourite),
  }),
  roomMenuFacet.of({
    id: 'mute', label: room => (room.notify === 'none' ? 'Turn notifications on' : 'Turn notifications off'), applies: isJoined,
    run: (room, {chat}) => chat.marks.notify(room.id, room.notify === 'none' ? 'on' : 'none'),
  }),
  roomMenuFacet.of({
    id: 'low-priority', label: room => (room.lowPriority ? 'Move out of low priority' : 'Move to low priority'), applies: isJoined,
    run: (room, {chat}) => chat.marks.lowPriority(room.id, !room.lowPriority),
  }),
]

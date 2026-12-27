import type {RoomSummary} from '@/chat/api'

/** The one count of unread messages over several chats, for the browser's tab and the way back. The app's icon has to
 *  say the same (`showUnreadCount`), but push code imports nothing from here. What a chat's setting keeps quiet isn't in it, as in the list. */
export const unreadIn = (rooms: readonly RoomSummary[]): number => rooms.reduce((total, {unread}) => total + unread, 0)

import type {RoomSummary} from '@/chat/api'

/** The one count of unread messages over several chats: for the app's icon, the browser's tab and the way back. What a chat's setting keeps quiet isn't in it, as in the list. */
export const unreadIn = (rooms: readonly Pick<RoomSummary, 'unread'>[]): number => rooms.reduce((total, {unread}) => total + unread, 0)

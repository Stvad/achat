import type {RoomSummary} from '@/chat/api'

/** The one count of unread messages over several chats. What a chat's setting keeps quiet isn't in it, as in the list. */
export const unreadIn = (rooms: readonly RoomSummary[]): number => rooms.reduce((total, {unread}) => total + unread, 0)

import type {RoomSummary} from '@/chat/api'

/** What achat calls the place where people talk: nobody has a room with a friend. */
export const placeWord = ({direct}: Pick<RoomSummary, 'direct'>): string => (direct ? 'chat' : 'room')

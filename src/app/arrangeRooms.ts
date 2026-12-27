import type {RoomSummary} from '@/chat/api'

const byRecency = (a: RoomSummary, b: RoomSummary) => b.lastActivity - a.lastActivity
/** Lower comes first. */
const placeOf = (room: RoomSummary) => (room.invited ? 0 : room.favourite ? 1 : 2)

const NONE = () => false
/** The room list in the order it's shown, with those that are `isLast` after the others. A search looks everywhere, so then nothing is set apart. */
export const arrangeRooms = (rooms: readonly RoomSummary[], query: string, isLast: (room: RoomSummary) => boolean = NONE): {main: RoomSummary[]; low: RoomSummary[]} => {
  const wanted = query.trim().toLowerCase()
  if (wanted) {
    const startsWith = (room: RoomSummary) => Number(room.name.toLowerCase().startsWith(wanted))
    return {
      main: rooms.filter(room => room.name.toLowerCase().includes(wanted)).sort((a, b) => startsWith(b) - startsWith(a) || byRecency(a, b)),
      low: [],
    }
  }
  const last = new Set(rooms.filter(isLast)) // asked once for each, because an extension can answer
  const sorted = [...rooms].sort((a, b) => Number(last.has(a)) - Number(last.has(b)) || placeOf(a) - placeOf(b) || byRecency(a, b))
  return {main: sorted.filter(room => !room.lowPriority), low: sorted.filter(room => room.lowPriority)}
}

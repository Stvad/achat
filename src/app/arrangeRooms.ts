import type {RoomSummary} from '@/chat/api'

/** Has something this person wants to be told about, or marked for later. */
export const notifies = (room: RoomSummary) => room.unread > 0 || room.markedUnread

const byRecency = (a: RoomSummary, b: RoomSummary) => b.lastActivity - a.lastActivity
/** Lower comes first. */
const placeOf = (room: RoomSummary) => (room.invited ? 0 : room.favourite ? 1 : 2)

/** Without rooms that are only there for their old messages. A search and the room that each goes on in still lead to them.
 *  One where something is new stays, and one that `keeps` something of this person's, such as a draft. */
export const withoutLeftBehind = (rooms: readonly RoomSummary[], keeps: (room: RoomSummary) => boolean): readonly RoomSummary[] =>
  rooms.filter(room => !room.leftBehind || room.unread > 0 || room.mentions > 0 || room.quietNews || room.markedUnread || room.unsent || room.sentTooLate || keeps(room))

/** What's worth going to: under "Unread", and for the keys to the next one. Whoever turned a group off doesn't want to hear of it at all. */
export const hasNews = (room: RoomSummary) => room.invited || notifies(room) || (room.quietNews && room.notify !== 'none')
/** The room list in the order it's shown, with those that are `isLast` after the others. A search looks everywhere, so then nothing is set apart. */
export const arrangeRooms = (rooms: readonly RoomSummary[], query: string, isLast: (room: RoomSummary) => boolean = () => false): {main: RoomSummary[]; low: RoomSummary[]} => {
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

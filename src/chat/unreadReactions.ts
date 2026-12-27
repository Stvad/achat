import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {sentAt, type ChatCore} from './core'
import {fieldsOf} from './raw'
import {REACTS_TO} from './reactionRule'

/** The newest ones. */
const MOST = 100

/**
 * Tells apart what the engine counts together: messages to read, and reactions to one's own (src/chat/reactionRule.ts).
 * No new message is where those are. And the engine counts one in a thread as one in the room, where reading never takes it away.
 */
export const createUnreadReactions = ({engine, userId}: ChatCore, changed: () => void) => {
  /** By room, for one state of the engine's counts. Until that was looked at, `found` is what it was before. */
  const rooms = new Map<string, {counts: string; found: number; isSettled: boolean}>()
  const isForMe = (event: unknown) => {
    const {sender, content, unsigned} = fieldsOf(event)
    return sender !== userId && fieldsOf(content)[REACTS_TO] === userId && !fieldsOf(unsigned).redacted_because
  }
  const look = async (roomId: string): Promise<number> => {
    const reactions = (await engine.rpc.timeline.events({room_id: roomId, event_type: 'm.reaction', limit: MOST})).filter(isForMe)
    if (!reactions.length) return 0
    const {main} = await engine.rpc.timeline.unreadDiagnostics({room_id: roomId, thread_roots: []})
    const readAt = main.receipt_event_id === null ? 0 : await sentAt(engine, roomId, main.receipt_event_id)
    return reactions.filter(event => Number(fieldsOf(event).origin_server_ts) > readAt).length
  }
  const lookedAt = ({room_id: roomId, counts: {unread, notifying, highlight}}: RoomListItemView) => {
    const counts = JSON.stringify([unread, notifying, highlight])
    const known = rooms.get(roomId)
    if (known?.counts === counts) return known
    const mine = {counts, found: known?.found ?? 0, isSettled: false}
    rooms.set(roomId, mine)
    look(roomId).catch(error => {
      console.warn('Couldn’t tell unread reactions from messages', error)
      return 0
    }).then(found => {
      Object.assign(mine, {found, isSettled: true})
      if (rooms.get(roomId) === mine) changed()
    })
    return mine
  }
  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, RoomSummary>()
  return {
    addTo: (room: RoomListItemView, summary: RoomSummary): RoomSummary => {
      const {notifying, unread, highlight} = room.counts
      if (!notifying) {
        rooms.delete(room.room_id)
        return summary
      }
      const {found, isSettled} = lookedAt(room)
      // What isn't a message can also be a call. That comes back once it's known, so that no number shows for a moment only.
      const besides = notifying - Math.max(unread, highlight)
      const unreadReactions = Math.max(0, Math.min(isSettled ? found : Math.max(found, besides), notifying - highlight))
      if (!unreadReactions) return summary
      const before = summaries.get(summary)
      if (before?.unreadReactions === unreadReactions) return before
      const without = {...summary, unread: summary.unread - unreadReactions, unreadInRoom: summary.unreadInRoom - unreadReactions, unreadReactions}
      summaries.set(summary, without)
      return without
    },
  }
}

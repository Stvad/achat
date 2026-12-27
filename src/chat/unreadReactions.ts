import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {sentAt, type ChatCore} from './core'
import {fieldsOf} from './raw'
import {REACTS_TO} from './reactionRule'
import {within} from './until'

/** The newest ones. */
const MOST = 100
/** The engine sets no limit, and may ask the server. */
const ANSWER_MS = 10_000

/** How many of those that notify can't be messages. In a room where not all of them notify, only mentions are known to be some. */
const besides = ({unread, notifying, highlight}: {unread: number; notifying: number; highlight: number}, {notification}: RoomListItemView) =>
  Math.max(0, notifying - Math.max(highlight, (notification.room ?? notification.default) === 'all' ? unread : 0))

/**
 * Tells apart what the engine counts together: messages to read, and reactions to one's own (src/chat/reactionRule.ts).
 * No new message is where those are. And the engine counts one in a thread as one in the room, where reading never takes it away.
 *
 * A number too high is harmless, but one too low hides a message or a call. So only what's known to be a reaction that notified is taken off.
 */
export const createUnreadReactions = ({engine, userId, onDispose}: ChatCore, changed: () => void) => {
  const {timeline, notifications} = engine.rpc
  /** By room, as the engine listed it last. While that's being looked at, `found` is from before. */
  const rooms = new Map<string, {view: RoomListItemView; found: number}>()
  const isForMe = (event: unknown) => {
    const {sender, content, unsigned} = fieldsOf(event)
    return sender !== userId && fieldsOf(content)[REACTS_TO] === userId && !fieldsOf(unsigned).redacted_because
  }
  const look = async (room: RoomListItemView): Promise<number> => {
    const roomId = room.room_id
    const reactions = (await timeline.events({room_id: roomId, event_type: 'm.reaction', limit: MOST})).filter(isForMe).map(fieldsOf)
    if (!reactions.length) return 0
    const [{items}, {main}] = await Promise.all([
      // Whoever reacts can't know whether that notifies here: it's turned off, or was then.
      notifications.inbox({filter: 'all', include_read: true, limit: MOST, room_id: roomId}), timeline.unreadDiagnostics({room_id: roomId, thread_roots: []}),
    ])
    const notified = new Set<unknown>(items.map(({event_id: id}) => id))
    const readAt = main.receipt_event_id === null ? 0 : await sentAt(engine, roomId, main.receipt_event_id)
    // By time, which can be wrong. That's why there's a limit.
    return Math.min(besides(main, room), reactions.filter(({event_id: id, origin_server_ts: at}) => notified.has(id) && Number(at) > readAt).length)
  }
  const lookAt = (view: RoomListItemView) => {
    const mine = {view, found: Math.min(rooms.get(view.room_id)?.found ?? 0, besides(view.counts, view))}
    rooms.set(view.room_id, mine)
    within(ANSWER_MS, look(view), 'The engine didn’t answer').catch(error => {
      console.warn('Couldn’t tell unread reactions from messages', error)
      return 0
    }).then(found => {
      if (rooms.get(view.room_id) !== mine || mine.found === found) return
      mine.found = found
      changed()
    })
    return mine
  }
  // The engine can note what notified a moment after it has counted it.
  onDispose(engine.onEvent(({type}) => { if (type === 'inbox_changed') for (const {view} of [...rooms.values()]) lookAt(view) }))

  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, RoomSummary>()
  return {
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      if (!view.counts.notifying) {
        rooms.delete(view.room_id)
        return summary
      }
      const known = rooms.get(view.room_id)
      const {found} = known?.view === view ? known : lookAt(view)
      if (!found) return summary
      const before = summaries.get(summary)
      if (before?.unreadReactions === found) return before
      const without = {...summary, unread: summary.unread - found, unreadInRoom: summary.unreadInRoom - found, unreadReactions: found}
      summaries.set(summary, without)
      return without
    },
  }
}

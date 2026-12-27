import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {NOTICES} from './calls'
import {sentAt, type ChatCore} from './core'
import {fieldsOf, type Raw} from './raw'
import {REACTS_TO} from './reactionRule'
import {within} from './until'

/** The newest ones. */
const MOST = 100
/** The engine sets no limit, and may ask the server. */
const ANSWER_MS = 10_000

/** What notifies and is no message. */
const CALLS = ['m.call.invite', ...NOTICES]

interface Found {
  /** How many to take off. */
  count: number
  /** How many are left then, of all that the engine knew. The list of rooms can lack some of those. */
  left: number
  /** The messages that they're about. Null until it's known. */
  about: readonly string[] | null
}
const NOTHING: Found = {count: 0, left: 0, about: []}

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
  /** By room, as the engine listed it last. While that's being looked at, `count` is from before. */
  const rooms = new Map<string, {view: RoomListItemView; found: Found}>()
  const isThere = (event: unknown) => fieldsOf(event).sender !== userId && !fieldsOf(fieldsOf(event).unsigned).redacted_because
  /** The newest ones of others, as far as this device has them. */
  const eventsIn = async (roomId: string, type: string) =>
    (await timeline.events({room_id: roomId, event_type: type, limit: MOST})).filter(isThere).map(fieldsOf)
  const look = async (room: RoomListItemView): Promise<Found> => {
    const roomId = room.room_id
    const everyReaction = await eventsIn(roomId, 'm.reaction')
    const reactions = everyReaction.filter(({content}) => fieldsOf(content)[REACTS_TO] === userId)
    if (!reactions.length) return NOTHING
    const [{items}, {main}, ...callsByType] = await Promise.all([
      // Whoever reacts can't know whether that notifies here: it's turned off, or was then.
      notifications.inbox({filter: 'all', include_read: true, limit: MOST, room_id: roomId}), timeline.unreadDiagnostics({room_id: roomId, thread_roots: []}),
      ...CALLS.map(type => eventsIn(roomId, type)),
    ])
    const notified = new Set<unknown>(items.map(({event_id: id}) => id))
    const readAt = main.receipt_event_id === null ? -1 : await sentAt(engine, roomId, main.receipt_event_id)
    // By time, because nothing here says what comes after what. One server's clock can be ahead, so there's a limit.
    const isNew = ({origin_server_ts: at}: Raw) => Number(at) > readAt
    const unread = reactions.filter(event => notified.has(event.event_id) && isNew(event))
    const calls = callsByType.flat().filter(isNew)
    const noMessages = new Set<unknown>([...everyReaction, ...calls].map(({event_id: id}) => id))
    // In some rooms not all messages notify, and not only mentions do.
    const messages = items.filter(({event_id: id, thread_root: thread, ts}) => ts > readAt && thread === null && !noMessages.has(id)).length
    const count = Math.max(0, Math.min(Math.min(besides(main, room), main.notifying - messages) - calls.length, unread.length))
    return {
      count, left: main.notifying - count,
      about: [...new Set(unread.map(({content}) => fieldsOf(fieldsOf(content)['m.relates_to']).event_id).filter(id => typeof id === 'string'))],
    }
  }
  const isSame = (one: Found, other: Found) => JSON.stringify(one) === JSON.stringify(other)
  const lookAt = (view: RoomListItemView) => {
    // Or a number would come and go with every message.
    const count = Math.min(rooms.get(view.room_id)?.found.count ?? 0, besides(view.counts, view))
    const mine: {view: RoomListItemView; found: Found} = {view, found: {count, left: 0, about: null}}
    rooms.set(view.room_id, mine)
    within(ANSWER_MS, look(view), 'The engine didn’t answer').catch((error): Found => {
      console.warn('Couldn’t tell unread reactions from messages', error)
      return {count: 0, left: 0, about: null}
    }).then(found => {
      if (rooms.get(view.room_id) !== mine || isSame(mine.found, found)) return
      mine.found = found
      changed()
    })
    return mine
  }
  // The engine can note what notified a moment after it has counted it.
  onDispose(engine.onEvent(({type}) => { if (type === 'inbox_changed') for (const {view} of [...rooms.values()]) lookAt(view) }))

  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, {found: Found; without: RoomSummary}>()
  return {
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      if (!view.counts.notifying) {
        rooms.delete(view.room_id)
        return summary
      }
      const known = rooms.get(view.room_id)
      const {found} = known?.view === view ? known : lookAt(view)
      if (isSame(found, NOTHING)) return summary
      const before = summaries.get(summary)
      if (before?.found === found) return before.without
      const {notifying} = view.counts
      const count = Math.min(found.count, notifying - Math.min(notifying, found.left))
      const without = {...summary, unread: summary.unread - count, unreadInRoom: summary.unreadInRoom - count, unreadReactions: found.about}
      summaries.set(summary, {found, without})
      return without
    },
  }
}

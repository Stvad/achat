import type {RoomListItemView} from '@/engine/generated/protocol'
import {REACTS_TO} from '../../shared/reactions'
import type {RoomSummary} from './api'
import {NOTICES} from './calls'
import {sentAt, type ChatCore} from './core'
import {fieldsOf, isRedacted, type Raw} from './raw'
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
  /** The messages that they're about. */
  about: readonly string[]
}
interface Looked extends Found {
  /** The engine counts what notified a moment before it notes that. Until then a new reaction can be what it has counted. */
  isSure: boolean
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
  /** By room, as the engine listed it last. While that's being looked at, `found` is from before. */
  const rooms = new Map<string, {view: RoomListItemView; found: Found; isSettled: boolean}>()
  /** Somebody asked about these, and wasn't told for sure. */
  const awaited = new Set<string>()
  /** The newest ones of others, as far as this device has them, also those that were taken back: the engine still has these among what notified. */
  const eventsIn = async (roomId: string, type: string) =>
    (await timeline.events({room_id: roomId, event_type: type, limit: MOST})).map(fieldsOf).filter(({sender}) => sender !== userId)
  const look = async (room: RoomListItemView): Promise<Looked> => {
    const roomId = room.room_id
    const everyReaction = await eventsIn(roomId, 'm.reaction')
    const reactions = everyReaction.filter(event => !isRedacted(event) && fieldsOf(event.content)[REACTS_TO] === userId)
    if (!reactions.length) return {...NOTHING, isSure: true}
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
    const calls = callsByType.flat().filter(event => !isRedacted(event) && isNew(event))
    const noMessages = new Set<unknown>([...everyReaction, ...calls].map(({event_id: id}) => id))
    // In some rooms not all messages notify, and not only mentions do.
    const messages = items.filter(({event_id: id, thread_root: thread, ts}) => ts > readAt && thread === null && !noMessages.has(id)).length
    const count = Math.max(0, Math.min(Math.min(besides(main, room), main.notifying - messages) - calls.length, unread.length))
    // What was deleted is still among the noted ones, but isn't counted.
    const isExplained = main.notifying <= Math.min(messages, main.unread) + calls.filter(({event_id: id}) => notified.has(id)).length + unread.length
    return {
      isSure: isExplained || reactions.every(event => notified.has(event.event_id) || !isNew(event)),
      count, left: count && main.notifying - count,
      about: [...new Set(unread.map(({content}) => fieldsOf(fieldsOf(content)['m.relates_to']).event_id).filter(id => typeof id === 'string'))],
    }
  }
  const isSame = (one: Found, other: Found) => JSON.stringify(one) === JSON.stringify(other)
  const lookAt = (view: RoomListItemView) => {
    const {room_id: roomId, counts} = view
    const before = rooms.get(roomId)?.found ?? NOTHING
    // The number stays, or it would come and go with every message.
    const mine = {view, found: before === NOTHING ? NOTHING : {...before, count: Math.min(before.count, besides(counts, view)), left: 0}, isSettled: false}
    rooms.set(roomId, mine)
    within(ANSWER_MS, look(view), 'The engine didn’t answer').then(({isSure, ...found}) => {
      if (rooms.get(roomId) !== mine) return
      // Every change draws the open conversation anew, so only if there is one.
      const isNews = !isSame(mine.found, found)
      Object.assign(mine, {isSettled: isSure}, isNews && {found})
      if ((isSure && awaited.delete(roomId)) || isNews) changed()
    }, error => {
      console.warn('Couldn’t tell unread reactions from messages', error)
      if (rooms.get(roomId) !== mine || isSame(mine.found, NOTHING)) return
      mine.found = NOTHING
      changed()
    })
    return mine
  }
  // The engine can note what notified a moment after it has counted it.
  onDispose(engine.onEvent(({type}) => { if (type === 'inbox_changed') for (const {view} of [...rooms.values()]) lookAt(view) }))

  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, {found: Found; without: RoomSummary}>()
  return {
    /** False while something that's new there may be a reaction, or a message, without anybody knowing. The interface hears when that's over. */
    isSettled: (roomId: string): boolean => {
      const isSettled = rooms.get(roomId)?.isSettled ?? true
      if (!isSettled) awaited.add(roomId)
      return isSettled
    },
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      if (!view.counts.notifying) {
        rooms.delete(view.room_id)
        awaited.delete(view.room_id) // the interface hears of that anyway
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

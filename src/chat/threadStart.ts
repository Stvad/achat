import type {TimelineItemView} from '@/engine/generated/protocol'
import {remembered} from './core'
import {isLocked, repliesTo} from './message'
import type {Timeline} from './timeline'

/** Unlike any number that the engine gives. The row stays when the thread's own message takes the place of the room's. */
const START = 'start'

/** A thread that begins with the message it's about as soon as its room has that. Its own list gets it only from the
 *  server, which can take long, and without a connection it never comes. `inRoom` is what the room has loaded. That goes up to
 *  the newest message, so with a thread's first one it has all the others. */
export const withStart = (thread: Timeline, threadId: string, inRoom: () => readonly TimelineItemView[]): Timeline => {
  const asStart = remembered((item: TimelineItemView): TimelineItemView => ({...item, id: START}))
  const isStart = ({event_id}: TimelineItemView) => event_id === threadId
  const inTheRoom = () => inRoom().find(isStart)
  /** One that can't be decrypted may be a reply: the engine doesn't say. */
  const mayBeReply = (item: TimelineItemView) => item.event_id !== null && (repliesTo(item) === threadId || isLocked(item))
  /** Whether each reply is here that the room knows of. One that's missing would come in below the start later, push away what
   *  somebody reads, and could be unread. Not so the newest, which the room can hear of a moment before a thread that's being
   *  followed. In one with nothing but what's being sent, only that can be it. */
  const isGapless = () => {
    const own = new Set(thread.items.map(({event_id}) => event_id))
    const known = inRoom()
    const replies = known.slice(known.findIndex(isStart) + 1).filter(mayBeReply)
    const missing = replies.filter(({event_id}) => !own.has(event_id))
    const isFollowed = thread.items.some(({event_id}) => event_id !== null)
    return missing.length === 0 || (missing.length === 1 && missing[0] === replies.at(-1) && (isFollowed || (missing[0].is_own && own.has(null))))
  }
  const beginsInRoom = () => inTheRoom() !== undefined && isGapless()
  const items = () => {
    const [own, start] = [thread.items, inTheRoom()]
    // When it's deleted, the engine tells the room, but often not the thread.
    const deleted = start?.content.kind === 'redacted' ? start : null
    return [...start && !own.some(isStart) && isGapless() ? [start] : [], ...own].map(item => (isStart(item) ? asStart(deleted ?? item) : item))
  }
  return Object.create(thread, {
    items: {get: items},
    reachedStart: {get: () => thread.reachedStart || beginsInRoom()},
    isCutOff: {get: () => thread.isCutOff && !beginsInRoom()},
  }) as Timeline
}

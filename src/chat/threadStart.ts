import type {TimelineItemView} from '@/engine/generated/protocol'
import {remembered} from './core'
import {repliesTo} from './message'
import type {Timeline} from './timeline'

/** Unlike any number that the engine gives. The row stays when the thread's own message takes the place of the room's. */
const START = 'start'

/** A thread that begins with the message it's about as soon as its room has that. Its own list gets it only from the
 *  server, which can take long, and without a connection it never comes. `inRoom` is what the room has loaded. That goes up to
 *  the newest message, so with a thread's first one it has all the others. */
export const withStart = (thread: Timeline, threadId: string, inRoom: () => readonly TimelineItemView[]): Timeline => {
  const asStart = remembered((item: TimelineItemView): TimelineItemView => ({...item, id: START}))
  const isStart = ({event_id}: TimelineItemView) => event_id === threadId
  const startInRoom = () => inRoom().find(isStart)
  const items = () => {
    const own = thread.items
    const given = own.some(isStart) ? undefined : startInRoom()
    return [...given ? [given] : [], ...own].map(item => (isStart(item) ? asStart(item) : item))
  }
  const hasAll = () => {
    if (!startInRoom()) return false
    const own = new Set(thread.items.map(({event_id}) => event_id))
    return inRoom().every(item => item.event_id === null || repliesTo(item) !== threadId || own.has(item.event_id))
  }
  return Object.create(thread, {
    items: {get: items},
    reachedStart: {get: () => thread.reachedStart || hasAll()},
    isCutOff: {get: () => thread.isCutOff && !startInRoom()},
  }) as Timeline
}

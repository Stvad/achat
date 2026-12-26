import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {isMessage, messageId} from './message'
import {NO_THREAD, type ThreadIn} from './threads'
import type {Timeline} from './timeline'

const PAGE = 100
/** Thousands of messages back. Further than anyone waits for, or than a phone can draw. */
const MOST_PAGES = 50
const LAST_ARRIVE_MS = 1000

/**
 * Loads older messages until `found` says yes or there are none left. Says whether it was found.
 *
 * The engine can also show only the messages around one, without all those in between. That view
 * leaves out messages in threads, or everything but one thread, so it can't be used here.
 */
export const loadBackTo = async (timeline: Timeline, found: () => boolean): Promise<boolean> => {
  await timeline.opened
  for (let pages = 0; !found(); pages++) {
    if (pages === MOST_PAGES) return false
    if (!timeline.reachedStart) await timeline.loadOlder(PAGE)
    // The engine can say that it has reached the start while the last messages are still on their way.
    else if (!(await timeline.changesWithin(LAST_ARRIVE_MS))) return false
  }
  return true
}

export const createHistory = (timelineOf: (roomId: string) => Timeline, threadIn: ThreadIn = NO_THREAD): ChatApi['history'] => ({
  hasOlder: roomId => !timelineOf(roomId).reachedStart,
  loadOlder: roomId => timelineOf(roomId).loadOlder(),
  loadBackTo: async (roomId, eventId) => {
    const timeline = timelineOf(roomId)
    const find = (): TimelineItemView | undefined => timeline.items.find(item => item.event_id === eventId)
    await loadBackTo(timeline, () => find() !== undefined)
    const item = find()
    if (!item || !isMessage(item)) throw new Error('That message isn’t there any more.')
    return messageId(item, threadIn(roomId))
  },
})

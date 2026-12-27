import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {isMessage, messageId, repliesTo} from './message'
import {NO_THREAD, type ThreadIn} from './threads'
import type {Timeline} from './timeline'

const PAGE = 100
/** Thousands of messages back. Further than anyone waits for, or than a phone can draw. */
const MOST_PAGES = 50
const LAST_ARRIVE_MS = 1000
const LOOK_AGAIN_MS = 1000

/**
 * Loads older messages until `found` says yes or there are none left. Says whether it was found.
 *
 * A jump to a message shows only those around it (`around.ts`). This is for what needs all in between, such as
 * where the unread ones begin.
 */
export const loadBackTo = async (timeline: Timeline, found: () => boolean, mostPages = MOST_PAGES): Promise<boolean> => {
  await timeline.opened
  let hasWaited = false
  let pages = 0
  /** Stays there after a failure, which then counts. */
  let page: Promise<void> | null = null
  while (!found()) {
    if (pages === mostPages) return false
    if (!timeline.reachedStart) {
      page ??= timeline.loadOlder(PAGE).then(() => {
        page = null
        pages++
      })
      // Something else can bring it first, such as what a thread has stored, while the server takes its time.
      await Promise.race([page, timeline.changesWithin(LOOK_AGAIN_MS)])
    } else if (timeline.isBehind && !hasWaited) {
      hasWaited = true
      await timeline.caughtUp()
    }
    // The engine can say that it has reached the start while the last messages are still on their way.
    else if (!(await timeline.changesWithin(LAST_ARRIVE_MS))) return false
  }
  return true
}

export const createHistory = (timelineOf: (roomId: string) => Timeline, threadIn: ThreadIn = NO_THREAD): Omit<ChatApi['history'], 'find'> => ({
  hasOlder: roomId => !timelineOf(roomId).reachedStart,
  isCutOff: roomId => timelineOf(roomId).isCutOff,
  isHeldUp: roomId => timelineOf(roomId).isHeldUp,
  isBehind: roomId => timelineOf(roomId).isBehind,
  loadOlder: roomId => timelineOf(roomId).loadOlder(),
  hasNewer: roomId => timelineOf(roomId).hasNewer,
  loadNewer: roomId => timelineOf(roomId).loadNewer(),
  loadBackTo: async (roomId, eventId) => {
    const timeline = timelineOf(roomId)
    const find = (): TimelineItemView | undefined => timeline.items.find(item => item.event_id === eventId)
    await loadBackTo(timeline, () => find() !== undefined)
    const item = find()
    if (!item || !isMessage(item) || (repliesTo(item) !== null && threadIn(roomId) === null)) throw new Error('That message isn’t there any more.')
    return messageId(item, threadIn(roomId))
  },
})

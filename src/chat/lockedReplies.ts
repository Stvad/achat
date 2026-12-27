import type {Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {isLocked, repliesTo, threadInSource} from './message'

const ANSWERS_MS = 3000

/** Until a message can be decrypted, the engine leaves out which thread it's in, though that isn't encrypted. So in `items` a
 *  reply seems to be in the room. Read there, it would never be new in its thread. */
export const createLockedReplies = (engine: Engine, roomId: string, shownIn: string | null, items: TimelineItemView[], foundOne: () => void) => {
  const known = new Map<string, string | null>()
  /** Again after each change, because the engine still leaves it out. */
  const fillIn = () => items.forEach((item, i) => {
    if (!isLocked(item)) return
    const threadId = shownIn ?? known.get(item.event_id ?? '')
    if (threadId) items[i] = {...item, thread_root: threadId}
  })
  const ask = async (eventId: string): Promise<string | null> => {
    const {source} = await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
    const threadId = threadInSource(source)
    known.set(eventId, threadId)
    if (threadId !== null) {
      fillIn()
      foundOne()
    }
    return threadId
  }
  return {
    fillIn,
    /** The thread a message is a reply in. For a locked one that takes a request, so only ask when it matters. Null also if there's no answer. */
    threadOf: async (item: TimelineItemView): Promise<string | null> => {
      if (!isLocked(item) || item.event_id === null) return repliesTo(item)
      const answer = known.get(item.event_id)
      if (answer !== undefined) return answer
      const asked = ask(item.event_id).catch(error => {
        console.warn('Couldn’t find out whether a message is in a thread', error)
        return null
      })
      return Promise.race([asked, new Promise<null>(resolve => setTimeout(resolve, ANSWERS_MS, null))])
    },
  }
}

import {EngineError, type Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {isLocked, repliesTo} from './message'

/** Someone waits for it with nothing to look at. */
export const ANSWER_MS = 3000

/** The thread an event says it's in. Its sender wrote it, so nothing about its shape is certain. */
const threadInSource = (source: string): string | null => {
  const {content} = JSON.parse(source) as {content?: {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null}
  const relation = content?.['m.relates_to']
  return relation?.rel_type === 'm.thread' && typeof relation.event_id === 'string' ? relation.event_id || null : null
}

/** It can work later. */
export const isForNow = (error: unknown) => error instanceof EngineError && ['rate_limited', 'unavailable'].includes(error.code)

export const askForThread = async (engine: Engine, roomId: string, eventId: string) =>
  threadInSource((await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})).source)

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
  const find = async (eventId: string) => {
    const threadId = await askForThread(engine, roomId, eventId)
    known.set(eventId, threadId)
    if (threadId === null) return
    fillIn()
    foundOne()
  }
  const asking = new Map<string, Promise<void>>()
  /** Once at a time: each reply that's found has the room drawn again, and that asks about the next one while others do. */
  const ask = (eventId: string) => {
    const asked = asking.get(eventId) ?? find(eventId).finally(() => asking.delete(eventId))
    asking.set(eventId, asked)
    return asked
  }
  return {
    fillIn,
    /** Like `repliesTo`, but for a locked message it takes a request, so only ask when it matters. Null also if the server can't
     *  say. Fails if there's no answer for now: taken for one, it would have the message read where it isn't. */
    threadOf: async (item: TimelineItemView): Promise<string | null> => {
      const {event_id: eventId} = item
      if (!isLocked(item) || eventId === null) return repliesTo(item)
      if (!known.has(eventId)) await Promise.race([
        ask(eventId).catch(error => { if (isForNow(error)) throw error }),
        new Promise((_, reject) => {
          setTimeout(() => {
            asking.delete(eventId) // the engine sets no limit, so it may never end
            reject(new Error('The server didn’t say in time which thread a message is in.'))
          }, ANSWER_MS)
        }),
      ])
      // Its key can have come meanwhile.
      return known.get(eventId) ?? repliesTo(items.find(({event_id}) => event_id === eventId) ?? item)
    },
  }
}

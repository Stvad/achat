import {EngineError, type Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {isLocked, repliesTo} from './message'
import {inTime} from './people'

/** Someone waits for it with nothing to look at. */
export const ANSWER_MS = 3000

/** The thread an event says it's in. Its sender wrote it, so nothing about its shape is certain. */
const threadInSource = (source: string): string | null => {
  const {content} = JSON.parse(source) as {content?: {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null}
  const relation = content?.['m.relates_to']
  return relation?.rel_type === 'm.thread' && typeof relation.event_id === 'string' ? relation.event_id || null : null
}

const isRefusal = (error: unknown): error is EngineError => error instanceof EngineError && error.code === 'rate_limited'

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
    /** Like `repliesTo`, but for a locked message it takes a request, so only ask when it matters. Null also if there's no answer.
     *  Fails if the server was asked too much: after enough others, that would pass for an answer about all that follow. */
    threadOf: async (item: TimelineItemView): Promise<string | null> => {
      const {event_id: eventId} = item
      if (!isLocked(item) || eventId === null) return repliesTo(item)
      let refusal: EngineError | null = null
      if (!known.has(eventId)) await inTime(ask(eventId).catch(error => { if (isRefusal(error)) refusal = error }), undefined, ANSWER_MS)
      if (refusal) throw refusal
      // Its key can have come meanwhile.
      return known.get(eventId) ?? repliesTo(items.find(({event_id}) => event_id === eventId) ?? item)
    },
  }
}

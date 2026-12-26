import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {openTimeline, type Timeline} from './timeline'

/** An item with the id its message goes by. */
export type Placed = readonly [id: string, item: TimelineItemView]

/**
 * Names messages so that a name never changes, or the row showing it would be rebuilt.
 *
 * Each timeline numbers its items by itself. Those numbers stay the same when a message being
 * sent gets its server's id, but the same message has another one in another timeline. So the
 * first name a message is given sticks to the server's id.
 */
export const createNames = () => {
  const names = new Map<string, string>()
  return (timeline: string, item: TimelineItemView): string => {
    const name = (item.event_id && names.get(item.event_id)) ?? `${timeline}/${item.id}`
    if (item.event_id) names.set(item.event_id, name)
    return name
  }
}

/** An older part of the conversation followed by the newest messages, once the two meet. */
export const join = (part: readonly TimelineItemView[], newest: readonly TimelineItemView[]) => {
  const positions = new Map(part.map((item, i) => [item.event_id, i]))
  const meeting = newest.findIndex(item => item.event_id !== null && positions.has(item.event_id))
  return {
    meets: meeting >= 0,
    older: meeting < 0 ? part : part.slice(0, positions.get(newest[meeting].event_id)),
    newest: meeting < 0 ? [] : newest.slice(meeting),
  }
}

/** What's shown of each room: its newest messages, or a part further back. */
export const createHistory = (core: Pick<ChatCore, 'engine' | 'changed'>, newestIn: (roomId: string) => Timeline) => {
  const parts = new Map<string, Timeline>()
  /** Goes up with each request, so one that takes long doesn't undo a later one. */
  const requests = new Map<string, number>()
  const nextRequest = (roomId: string) => {
    const request = (requests.get(roomId) ?? 0) + 1
    requests.set(roomId, request)
    return request
  }
  const nameOf = createNames()
  const place = (timeline: Timeline, items: readonly TimelineItemView[]) => items.map((item): Placed => [nameOf(timeline.name, item), item])
  const read = (roomId: string): {meets: boolean; items: Placed[]} => {
    const [part, newest] = [parts.get(roomId), newestIn(roomId)]
    if (!part) return {meets: true, items: place(newest, newest.items)}
    const joined = join(part.items, newest.items)
    return {meets: joined.meets, items: [...place(part, joined.older), ...place(newest, joined.newest)]}
  }
  const idOf = (roomId: string, eventId: string) => read(roomId).items.find(([, item]) => item.event_id === eventId)?.[0]

  /** Shows the part around `eventId` and answers with what `find` finds there, or changes nothing. */
  const goTo = async (roomId: string, eventId: string, find: () => string | undefined): Promise<string> => {
    const known = find()
    if (known) return known
    const request = nextRequest(roomId)
    const part = openTimeline(core.engine, roomId, {kind: 'event', event_id: eventId}, () => core.changed(roomId))
    try {
      await part.opened
      if (requests.get(roomId) !== request) throw new Error('Something else was asked for since.')
    } catch (e) {
      part.close()
      throw e
    }
    const previous = parts.get(roomId)
    parts.set(roomId, part)
    const id = find()
    if (!id) {
      if (previous) parts.set(roomId, previous)
      else parts.delete(roomId)
      part.close()
      throw new Error('That message isn’t there any more.')
    }
    previous?.close()
    void core.changed(roomId)
    return id
  }

  const api: ChatApi['history'] = {
    hasOlder: roomId => !(parts.get(roomId) ?? newestIn(roomId)).reachedStart,
    loadOlder: roomId => (parts.get(roomId) ?? newestIn(roomId)).load('backward'),
    hasNewer: roomId => {
      const part = parts.get(roomId)
      return !!part && !join(part.items, newestIn(roomId).items).meets
    },
    loadNewer: async roomId => {
      const part = parts.get(roomId)
      if (!part) return
      // The part's end is where the conversation ended when it was asked for. What came since is in the newest messages.
      await (part.reachedEnd ? newestIn(roomId).load('backward') : part.load('forward'))
    },
    showAround: (roomId, eventId) => goTo(roomId, eventId, () => idOf(roomId, eventId)),
    showNewest: roomId => {
      nextRequest(roomId)
      const part = parts.get(roomId)
      if (!part) return
      parts.delete(roomId)
      part.close()
      void core.changed(roomId)
    },
  }
  return {
    api, read, idOf, goTo,
    /** Null for a message among the newest ones, which the engine finds by itself. */
    subscriptionOf: (roomId: string, id: string) => {
      const newest = newestIn(roomId)
      return newest.items.some(item => nameOf(newest.name, item) === id) ? null : parts.get(roomId)?.subscription ?? null
    },
  }
}

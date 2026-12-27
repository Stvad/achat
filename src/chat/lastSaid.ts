import type {LatestEventView, RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {loadBackTo} from './history'
import {isInPassing} from './message'
import {toPreview} from './rooms'
import {nameOf} from './names'
import {possibleTime} from './time'
import {openTimeline} from './timeline'

/** What a room shows in the list about the last thing said there. */
type Shown = Pick<RoomSummary, 'preview' | 'lastActivity'>
interface Said {
  shown: Shown
  eventId: string | null
  own: boolean
}
interface Found {
  /** The engine's view of the room, a new one whenever anything in it changes. */
  view: RoomListItemView
  latestId: string
  /** What was said before it. Null if it was itself said, or nothing else was found. */
  before: Said | null
}

const NEARBY = 50

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
/** An event as it's stored, so everything in it may be anything. */
const readRaw = (event: unknown, me: string) => {
  const {event_id: id, sender, content} = fieldsOf(event)
  const {msgtype, 'm.relates_to': relation} = fieldsOf(content)
  const {rel_type: related} = fieldsOf(relation)
  const inPassing = msgtype === 'm.notice' && related === 'm.thread' && sender !== me
  return {id, inPassing, isSaid: !inPassing && typeof msgtype === 'string' && msgtype !== 'm.key.verification.request' && related !== 'm.replace'}
}

const partsOf = ({content}: TimelineItemView): Pick<LatestEventView, 'kind' | 'body'> | null => {
  switch (content.kind) {
    case 'message': return {kind: 'text', body: content.body}
    case 'image':
    case 'video':
    case 'file': return {kind: content.kind, body: content.caption ?? ''}
    case 'audio': return {kind: content.voice ? 'voice' : 'audio', body: content.caption ?? ''}
    case 'location': return {kind: 'location', body: content.body}
    case 'sticker': return {kind: 'sticker', body: ''}
    case 'poll': return {kind: 'poll', body: content.poll.question}
    default: return null
  }
}

/**
 * What a program says in passing in a thread, such as each step of @Claude's, neither moves its room up in the list
 * nor becomes its preview (decision 13). The engine's latest message doesn't say whether it's one, so that's looked up:
 * one stored message when a room has a new one, and more only if that was said in passing.
 */
export const createLastSaid = ({engine, userId}: ChatCore, changed: () => void) => {
  const {timeline} = engine.rpc
  const found = new Map<string, Found>()
  /** Rooms where it's being looked up, and whether the interface has to hear when that's over. */
  const looking = new Map<string, boolean>()
  const failed = new Set<string>()
  const lastShown = new Map<string, Said>()

  /** One after the other, because after a start there's one for each room, and the engine has more important things to do. */
  let line: Promise<unknown> = Promise.resolve()
  /** The newest messages on this device, from the newest on. */
  const stored = (roomId: string, limit: number) => {
    const read = line.then(() => timeline.events({room_id: roomId, event_type: 'm.room.message', limit}))
    line = read.catch(() => {})
    return read.then(events => events.map(event => readRaw(event, userId)))
  }
  /** From the server if it isn't on this device. */
  const itemOf = async (roomId: string, eventId: string): Promise<TimelineItemView | undefined> => (await timeline.eventItems({room_id: roomId, event_ids: [eventId]}))[0]
  const isSaid = (item: TimelineItemView) => item.event_id !== null && !isInPassing(item) && partsOf(item) !== null
  const further = async (roomId: string): Promise<TimelineItemView | undefined> => {
    const all = openTimeline(engine, roomId, async () => {})
    try {
      const last = () => all.items.findLast(isSaid)
      await loadBackTo(all, () => last() !== undefined)
      return last()
    } finally {
      all.close()
    }
  }
  const look = async (roomId: string, latestId: string, withNames: boolean): Promise<Found['before']> => {
    const isLatest = ({id}: {id: unknown}) => id === latestId
    const newest = (await stored(roomId, 1)).find(isLatest)
    if (newest && !newest.inPassing) return null
    const events = await stored(roomId, NEARBY)
    let isStep = (newest ?? events.find(isLatest))?.inPassing
    if (isStep === undefined) {
      // After missing some, the device can have only what came after it, such as an edit of something else.
      const latest = await itemOf(roomId, latestId)
      isStep = latest !== undefined && isInPassing(latest)
    }
    if (!isStep) return null
    const known = found.get(roomId)
    // With the one from the last time still there, nothing is missing in between.
    const id = events.find(event => event.isSaid)?.id ?? (events.some(event => event.id === known?.latestId) ? known?.before?.eventId : undefined)
    const near = typeof id === 'string' ? await itemOf(roomId, id) : undefined
    const item = near && isSaid(near) ? near : await further(roomId)
    if (!item) return null
    const sender_label = withNames ? nameOf(item.sender ?? '', item.sender_name, item.sender_name_ambiguous) : null
    return {eventId: item.event_id!, own: item.is_own, shown: {preview: toPreview({...partsOf(item)!, own: item.is_own, sender_label}), lastActivity: possibleTime(item.timestamp)}}
  }

  const startLooking = (view: RoomListItemView, {event_id: latestId, sender_label: label}: LatestEventView) => {
    const {room_id: roomId} = view
    if (looking.has(roomId)) return
    looking.set(roomId, false)
    const end = (before: Found['before']) => {
      const isAwaited = looking.get(roomId)
      looking.delete(roomId)
      found.set(roomId, {view, latestId: latestId!, before})
      if (before || isAwaited) changed()
    }
    look(roomId, latestId!, label !== null).then(end, error => {
      console.warn('Couldn’t find the last thing said in a room', error)
      failed.add(roomId)
      end(null)
    })
  }
  const stopListening = engine.onEvent(event => {
    if (event.type !== 'sync_status' || event.state !== 'live' || !failed.size) return
    failed.forEach(roomId => found.delete(roomId))
    failed.clear()
    changed()
  })

  const summaries = new WeakMap<RoomSummary, {shown: Shown; summary: RoomSummary}>()
  const withShown = (room: RoomSummary, shown: Shown): RoomSummary => {
    const known = summaries.get(room)
    if (known?.shown === shown) return known.summary
    const summary = {...room, ...shown}
    summaries.set(room, {shown, summary})
    return summary
  }
  return {
    /** The same summary, with what was said last. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, room: RoomSummary): RoomSummary => {
      const [latest, known, before] = [view.latest_event, found.get(room.id), lastShown.get(room.id)]
      let instead: Said | null = null
      if (latest && latest.event_id !== null && view.state === 'joined' && latest.kind === 'text' && !latest.own && !latest.sending) {
        const isKnown = known?.latestId === latest.event_id
        // What was said before it can be changed or deleted meanwhile.
        if (!isKnown || (known.before && known.view !== view)) startLooking(view, latest)
        // Not a step while that's being found out, or the room would go up in the list for a moment each time.
        if (!isKnown && before) {
          looking.set(room.id, true)
          return withShown(room, before.shown)
        }
        instead = isKnown ? known.before : null
      }
      lastShown.set(room.id, instead ?? {shown: {preview: room.preview, lastActivity: room.lastActivity}, eventId: latest?.event_id ?? null, own: latest?.own ?? false})
      return instead ? withShown(room, instead.shown) : room
    },
    /** Which message of somebody else a room's summary shows now. */
    from: (roomId: string): string | null => {
      const last = lastShown.get(roomId)
      return last && !last.own ? last.eventId : null
    },
    stop: stopListening,
  }
}

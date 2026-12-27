import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import type {Loaded} from './happenings'
import {possibleTime} from './time'

/** How Element Call says that somebody calls, under the name it has now and the one it will get. The engine leaves both out
 *  of a room's list, whatever is asked for. The calls between two people, `m.call.invite`, are in there. */
const NOTICES = ['org.matrix.msc4075.rtc.notification', 'm.rtc.notification']
/** The newest of each. */
const MOST = 100

type Raw = Partial<Record<string, unknown>>
const fieldsOf = (value: unknown): Raw => (typeof value === 'object' && value !== null ? value as Raw : {})

/** As it would be in the list, but for the name. Null for one that was deleted, which has nothing in it. */
const toCall = ({event_id: id, sender, origin_server_ts: time, content}: Raw): Loaded | null =>
  (typeof id === 'string' && typeof sender === 'string' && typeof time === 'number' && time >= 0 && typeof fieldsOf(content).notification_type === 'string'
    ? {id, event_id: id, row: 'event', sender, sender_name: null, sender_name_ambiguous: false, timestamp: possibleTime(time), content: {kind: 'call_invite'}}
    : null)

interface Room {
  /** What the engine lists, as it is now. */
  items: readonly TimelineItemView[]
  calls: Map<string, Loaded>
  /** Callers of whom nothing else is loaded, by id. */
  names: Map<string, Pick<Loaded, 'sender_name' | 'sender_name_ambiguous'>>
  loads: number | null
  looking: boolean
}

/** The calls that aren't in the engine's list, for the rooms that are open. */
export const createCalls = ({engine, changed, onDispose}: ChatCore) => {
  const {timeline, widgets} = engine.rpc
  const rooms = new Map<string, Room>()

  /** Whether that changes something: one more, or one fewer. */
  const take = ({calls}: Room, event: Raw): boolean => {
    const call = toCall(event)
    if (!call) return calls.delete(event.event_id as string)
    if (calls.has(call.id)) return false
    calls.set(call.id, call)
    return true
  }
  /** The engine may ask the server for this, so nothing waits for it. */
  const findNames = (roomId: string, {calls, names, items}: Room) => {
    for (const {id, sender} of calls.values()) {
      if (names.has(sender!) || items.some(item => item.sender === sender)) continue
      names.set(sender!, {sender_name: null, sender_name_ambiguous: false})
      timeline.eventItems({room_id: roomId, event_ids: [id]}).then(([item]) => {
        if (!item) return
        names.set(sender!, item)
        void changed(roomId)
      }).catch(() => names.delete(sender!))
    }
  }
  /** Only in what's on the device. */
  const look = async (roomId: string, room: Room) => {
    if (room.looking) return
    room.looking = true
    const {loads} = room
    try {
      const events = (await Promise.all(NOTICES.map(event_type => timeline.events({room_id: roomId, event_type, limit: MOST})))).flat()
      const news = events.filter(event => take(room, fieldsOf(event)))
      if (news.length) void changed(roomId)
      findNames(roomId, room)
    } catch (error) {
      console.warn('Calls couldn’t be looked up', error)
      room.loads = null // so the next change tries again
    } finally {
      room.looking = false
    }
    if (room.loads !== null && room.loads !== loads) await look(roomId, room)
  }

  // The one way to hear of what the engine leaves out. It passes on what's new, and nothing of what's loaded from before.
  let hears: Promise<unknown> | null = null
  onDispose(engine.onEvent(event => {
    if (event.type !== 'widget_room_event') return
    const heard = fieldsOf(event.event)
    const roomId = heard.room_id as string
    const room = rooms.get(roomId)
    if (!room) return
    if (NOTICES.includes(heard.type as string)) {
      take(room, heard)
      findNames(roomId, room)
    // Which place has it depends on the version of the room.
    } else if (heard.type !== 'm.room.redaction' || ![heard.redacts, fieldsOf(heard.content).redacts].some(id => room.calls.delete(id as string))) return
    void changed(roomId)
  }))

  return {
    /** `items` can also be messages around an old one, which don't reach the end. */
    in: (roomId: string, items: readonly TimelineItemView[], reachedStart: boolean, reachesEnd = true): readonly Loaded[] => {
      const room = rooms.get(roomId)
      if (!room?.calls.size) return items
      const named = [...room.calls.values()].map(call => {
        const isCaller = ({sender}: TimelineItemView) => sender === call.sender
        const {sender_name, sender_name_ambiguous} = items.findLast(isCaller) ?? room.items.findLast(isCaller) ?? room.names.get(call.sender!) ?? call
        return {...call, sender_name, sender_name_ambiguous}
      })
      return withCalls(items, named, reachedStart, reachesEnd)
    },
    /** Looks for them in an open room, once for each value of `loads`. */
    follow: (roomId: string, {loads, items}: {loads: number; items: readonly TimelineItemView[]}) => {
      hears ??= widgets.setWidgetFeed({enabled: true}).catch(error => console.warn('New calls won’t show at once', error))
      const room = rooms.get(roomId) ?? {items, calls: new Map(), names: new Map(), loads: null, looking: false}
      rooms.set(roomId, room)
      if (room.loads === loads) return
      room.loads = loads
      void look(roomId, room)
    },
    forget: (roomId: string) => void rooms.delete(roomId),
  }
}

/** After how many of these something from that time belongs: where the fewest are on the wrong side of it. One person's
 *  clock can be wrong, and mustn't move what others did. */
const placeAt = (items: readonly Loaded[], time: number): number => {
  let [place, wrong, fewest] = [0, 0, 0]
  items.forEach(({event_id, timestamp}, i) => {
    if (event_id === null) return
    wrong += timestamp <= time ? -1 : 1
    if (wrong <= fewest) [place, fewest] = [i + 1, wrong]
  })
  return place
}

/** With these among them. Only the time says where they belong, and before what's loaded nobody knows. Nor after it, for messages
 *  around an old one. */
export const withCalls = (items: readonly Loaded[], calls: readonly Loaded[], reachedStart: boolean, reachesEnd = true): readonly Loaded[] => {
  if (!calls.length) return items
  const all = [...items]
  for (const call of calls.toSorted((one, other) => one.timestamp - other.timestamp)) {
    const place = placeAt(all, call.timestamp)
    if ((place > 0 || reachedStart) && (place < all.length || reachesEnd)) all.splice(place, 0, call)
  }
  return all
}

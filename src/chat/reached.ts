import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {createKeptReached, type KeptReached} from './keptReached'
import {isInPassing, isMessage, repliesTo} from './message'
import {readUpTo, type Told} from './reading'
import {personIn} from './rooms'
import {openTimeline, placeOf} from './timeline'

/** The engine sets no limit. */
const ANSWER_MS = 20_000
const NOTHING: KeptReached = {readUpTo: 0, last: null}

/** With a `send_state`, it hasn't come back from the server, and its time is this device's. */
export const hasArrived = (item: TimelineItemView) => item.event_id !== null && !item.send_state

/**
 * Whether the other one in a chat with one person has read what this person wrote. One rule for the list of rooms and the conversation: they have
 * if they've read a message of this person's that was sent then or later. All those times are from one server, this person's own.
 *
 * What was read stays read. The engine doesn't see to that: it moves the sign of it on to whatever they send next, such as a new name, and that says
 * nothing (`readUpTo`). In a group, `Message.seenBy` says who is where, and nothing here is about those.
 */
export const createReached = ({engine, userId, rooms, onDispose}: ChatCore, {itemsIn, lastOf, changed}: {
  /** What an open room has loaded. */
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  /** The message that the list shows (`createLastSaid`). Null while it's being sent. */
  lastOf: (view: RoomListItemView) => {eventId: string; own: boolean} | null
  /** The list has to be drawn again, and what's shown of this room. */
  changed: (roomId: string) => void
}) => {
  const kept = createKeptReached(userId)
  const known = new Map(kept.all())
  /** By place. Not kept: opening a thread finds it out. */
  const inThreads = new Map<string, number>()
  /** By room and person, outside of threads. The engine has a sign for each at one event only, which moves on when they change their name. Not kept
   *  either: what follows from it is, in a chat with one person. */
  const told = new Map<string, Map<string, {eventId: string; at: number | null}>>()
  let isOver = false
  onDispose(() => { isOver = true })
  const viewOf = (roomId: string) => rooms().find(({room_id}) => room_id === roomId)
  const personOf = (roomId: string) => {
    const view = viewOf(roomId)
    return view ? personIn(view) : null
  }

  /** When the message was sent that the list shows, if it's this person's and in the room itself. */
  const lastIn = (view: RoomListItemView, items: readonly TimelineItemView[]): KeptReached['last'] => {
    const id = view.latest_event?.event_id
    const said = items.findLast(item => isMessage(item) && !isInPassing(item) && item.event_id !== null)
    return id && said?.is_own && hasArrived(said) && repliesTo(said) === null ? {id, at: said.timestamp} : null
  }
  const learn = (roomId: string, threadId: string | null, items: readonly TimelineItemView[]) => {
    const [view, person] = [viewOf(roomId), personOf(roomId)]
    if (!view || person === null) return
    const upTo = readUpTo(items, person, threadId, threadId === null ? told.get(roomId) : undefined)
    if (threadId !== null) return void inThreads.set(placeOf(roomId, threadId), Math.max(upTo, inThreads.get(placeOf(roomId, threadId)) ?? 0))
    const before = known.get(roomId) ?? NOTHING
    const now = {readUpTo: Math.max(upTo, before.readUpTo), last: lastIn(view, items) ?? before.last}
    if (now.readUpTo === before.readUpTo && now.last?.id === before.last?.id && now.last?.at === before.last?.at) return
    known.set(roomId, now)
    if (!isOver) kept.keep(roomId, now)
    changed(roomId)
  }

  /** One after the other: after signing in there can be one for each chat, and the engine has more important things to do. */
  const inTurn = fewAtOnce(1, ANSWER_MS)
  /** By room, for which last thing it was looked at. Again only when there's news. */
  const looked = new Map<string, string>()
  let failed: string[] = []
  /** Rooms with news from before they were listed, as right after a start. */
  const unlisted = new Set<string>()
  const look = (roomId: string, id: string) => {
    if (looked.get(roomId) === id) return
    looked.set(roomId, id)
    inTurn(async () => {
      if (isOver || looked.get(roomId) !== id) return
      // Without a list of messages, the engine says nothing of who has read what.
      const all = openTimeline(engine, roomId, async () => {})
      try {
        await all.opened
        learn(roomId, null, all.items)
      } finally {
        all.close()
      }
    }).catch(error => {
      console.warn('Whether the last message of a chat was read isn’t known', error)
      failed.push(roomId)
    })
  }
  const isMine = (view: RoomListItemView) => view.state === 'joined' && personIn(view) !== null && !!lastOf(view)?.own
  const lookAgain = (roomId: string) => {
    looked.delete(roomId)
    const view = viewOf(roomId)
    if (view && isMine(view) && !itemsIn(roomId).length) look(roomId, view.latest_event!.event_id!)
  }
  onDispose(engine.onEvent(event => {
    if (event.type !== 'sync_status' || event.state !== 'live' || !failed.length) return
    const again = failed
    failed = []
    again.forEach(lookAgain)
  }))
  onDispose(engine.onReceipts(news => {
    for (const {roomId, personId, eventId, at, threadId} of news) {
      if (personId === userId) continue
      if (threadId === null) {
        const inRoom = told.get(roomId) ?? new Map<string, {eventId: string; at: number | null}>()
        // The one for threads as well, and the one without them, can come together.
        if ((inRoom.get(personId)?.at ?? 0) <= (at ?? 0)) told.set(roomId, inRoom.set(personId, {eventId, at}))
      }
      const items = itemsIn(roomId)
      if (items.length) {
        // An open one hears of the rest by itself.
        if (items.some(item => item.event_id === eventId && !item.read_by.includes(personId))) {
          learn(roomId, null, items)
          changed(roomId)
        }
        continue
      }
      if (!viewOf(roomId)) unlisted.add(roomId)
      else if (personId === personOf(roomId)) lookAgain(roomId)
    }
  }))

  const of = (roomId: string, threadId: string | null, item: TimelineItemView): boolean | null => {
    if (!item.is_own || item.event_id === null || personOf(roomId) === null) return null
    if (!hasArrived(item)) return false
    const upTo = [
      // What a thread is about is in the room and in the thread.
      threadId === null || threadId === item.event_id ? known.get(roomId)?.readUpTo : undefined, inThreads.get(placeOf(roomId, threadId ?? item.event_id)),
    ]
    return upTo.some(at => at !== undefined && at >= item.timestamp)
  }
  const isLastRead = (view: RoomListItemView, id: string): boolean => {
    const roomId = view.room_id
    const items = itemsIn(roomId)
    const item = items.find(({event_id}) => event_id === lastOf(view)?.eventId)
    if (item) return of(roomId, repliesTo(item), item) ?? false
    if (unlisted.delete(roomId) || known.get(roomId)?.last?.id !== id) {
      if (items.length) learn(roomId, null, items)
      else look(roomId, id)
    }
    const now = known.get(roomId)
    return now?.last?.id === id && now.readUpTo >= now.last.at
  }

  const summaries = new WeakMap<RoomSummary, RoomSummary>()
  return {
    /** Call with what a room or a thread has loaded, whenever that changes. */
    learn,
    /** For `Message.read`. */
    of,
    /** For `seenBy`. */
    told: (roomId: string, threadId: string | null): Told | undefined => (threadId === null ? told.get(roomId) : undefined),
    /** `summary` has what was said last. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      const id = view.latest_event?.event_id
      if (!id || !isMine(view)) return summary
      const previewRead = isLastRead(view, id)
      const before = summaries.get(summary)
      if (before?.previewRead === previewRead) return before
      const read = {...summary, previewRead}
      summaries.set(summary, read)
      return read
    },
  }
}

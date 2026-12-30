import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {createKeptReached, type KeptReached} from './keptReached'
import {createKeptReceipts} from './keptReceipts'
import {hasArrived, isInPassing, isMessage, repliesTo} from './message'
import {fieldsOf, isId, reactionIn} from './raw'
import {readUpTo, type Told, type ToldRead} from './reading'
import {personIn} from './rooms'
import {openTimeline, placeOf} from './timeline'
import {until} from './until'

/** The engine sets no limit. */
const ANSWER_MS = 20_000
/** By then, it has stored what it told of. */
const STORED_MS = 3000

/**
 * Whether the other one in a chat with one person has read what this person wrote. One rule for the list of rooms and the conversation: they have
 * if they've read a message of this person's that was sent then or later (`readUpTo`). All those times are from one server, this person's own.
 *
 * What was read stays read, though the engine's sign of it can move on to something that says nothing. In a group, `Message.seenBy` says who is
 * where, and nothing here is about those.
 */
export const createReached = ({engine, userId, rooms, onDispose}: ChatCore, {itemsIn, lastOf, learnAgain, changed}: {
  /** What an open room has loaded. */
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  /** The message that the list shows (`createLastSaid`). Null while it's being sent. */
  lastOf: (view: RoomListItemView) => {eventId: string; own: boolean} | null
  /** Calls `learn` for all that's open of a room. */
  learnAgain: (roomId: string) => void
  /** The list has to be drawn again, and what's shown of this room. */
  changed: (roomId: string) => void
}) => {
  const kept = createKeptReached(userId)
  const known = new Map(kept.all())
  /** By person and place. Not kept: opening a thread finds it out. */
  const inThreads = new Map<string, number>()
  const keptReceipts = createKeptReceipts(userId)
  /** By place and person. Those in threads aren't kept either. */
  const told = keptReceipts.all()
  let isOver = false
  onDispose(() => { isOver = true })
  const viewOf = (roomId: string) => rooms().find(({room_id}) => room_id === roomId)
  const inThread = (personId: string, roomId: string, threadId: string) => `${personId} ${placeOf(roomId, threadId)}`
  /** A chat can become one with somebody else. */
  const knownOf = (roomId: string, personId: string): KeptReached => {
    const now = known.get(roomId)
    return now?.personId === personId ? now : {personId, readUpTo: 0, last: null}
  }

  /** `latest` is what the engine called the last thing said there when `items` were asked for. An edit isn't among them, but its message is. */
  const lastIn = (items: readonly TimelineItemView[], view: RoomListItemView, latest: string | undefined): KeptReached['last'] => {
    const id = view.latest_event?.event_id
    const itself = items.find(({event_id}) => event_id === id)
    const said = itself ?? (id === latest ? items.findLast(item => isMessage(item) && !isInPassing(item) && item.event_id !== null) : undefined)
    if (!id || !said?.is_own || !isMessage(said) || !hasArrived(said) || repliesTo(said) !== null) return null
    const isEdited = 'edited' in said.content && said.content.edited
    return itself || isEdited ? {id, at: said.timestamp} : null
  }
  const keepTold = (roomId: string) => {
    const inRoom = told.get(roomId)
    if (inRoom && !isOver) keptReceipts.keep(roomId, inRoom)
  }
  /** A receipt can be for something that the list doesn't show, such as a reaction. Then the engine has its sign at the last thing before that. But the
   *  sign moves with whatever they send, and has the time of that. So where it was is noted for as long as it has the receipt's own time. */
  const place = (roomId: string, threadId: string | null, items: readonly TimelineItemView[]) => {
    const there = told.get(placeOf(roomId, threadId))
    let isNew = false
    there?.forEach((all, personId) => {
      const placed = all.map(one => {
        const at = items.findLast(item => item.read_timestamps[personId] === one.at)?.event_id ?? one.eventId
        return at === one.eventId ? one : {...one, eventId: at}
      })
      if (placed.every((one, i) => one === all[i])) return
      isNew = true
      there.set(personId, placed)
    })
    if (isNew && threadId === null) keepTold(roomId)
  }
  const learn = (roomId: string, threadId: string | null, items: readonly TimelineItemView[], latest?: string) => {
    place(roomId, threadId, items)
    const view = viewOf(roomId)
    const personId = view ? personIn(view) : null
    if (!view || personId === null) return
    if (threadId !== null) {
      const [place, upTo] = [inThread(personId, roomId, threadId), readUpTo(items, personId, threadId, told.get(placeOf(roomId, threadId)))]
      if (upTo <= (inThreads.get(place) ?? 0)) return
      inThreads.set(place, upTo)
      return changed(roomId) // the message that the thread is about has a mark there too
    }
    const before = knownOf(roomId, personId)
    const now = {personId, readUpTo: Math.max(readUpTo(items, personId, null, told.get(roomId)), before.readUpTo), last: lastIn(items, view, latest) ?? before.last}
    if (now.readUpTo === before.readUpTo && now.last?.id === before.last?.id && now.last?.at === before.last?.at) return
    known.set(roomId, now)
    if (!isOver) kept.keep(roomId, now)
    changed(roomId)
  }

  /** One after the other: after signing in there can be one for each chat, and the engine has more important things to do. */
  const inTurn = fewAtOnce(1, ANSWER_MS)
  /** By room, for which last thing it was looked at. Again only when there's news. */
  const looked = new Map<string, string>()
  const failed: string[] = []
  /** By room, when the other one was heard to react since it was looked at. The engine can tell of that before its lists have it. */
  const sentSince = new Map<string, {personId: string; at: number}>()
  const look = (roomId: string, id: string) => {
    if (looked.get(roomId) === id) return
    looked.set(roomId, id)
    inTurn(async () => {
      if (isOver || looked.get(roomId) !== id) return
      const sent = sentSince.get(roomId)
      sentSince.delete(roomId)
      // Without a list of messages, the engine says nothing of who has read what.
      const all = openTimeline(engine, roomId, async () => {})
      try {
        await all.opened
        if (sent) await until(() => isOver || all.items.some(item => (item.read_timestamps[sent.personId] ?? 0) >= sent.at), STORED_MS)
        if (!isOver) learn(roomId, null, all.items, id)
      } finally {
        all.close()
      }
    }).catch(error => {
      console.warn('Whether the last message of a chat was read isn’t known', error)
      failed.push(roomId)
    })
  }
  /** Then `addTo` looks at them again, if it still has to. */
  const lookAgain = (roomIds: Iterable<string>) => {
    for (const roomId of roomIds) {
      looked.delete(roomId)
      changed(roomId)
    }
  }
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state === 'live') lookAgain(failed.splice(0))
    if (event.type !== 'widget_room_event') return // turned on by `createNewReactions`
    // The server sends no receipt for a reaction, and an open chat hears of it by itself.
    const heard = fieldsOf(event.event)
    const {room_id: roomId, origin_server_ts: at} = heard
    if (!isId(roomId) || !looked.has(roomId) || itemsIn(roomId).length || typeof at !== 'number') return
    const [view, sender] = [viewOf(roomId), reactionIn(heard)?.sender]
    if (!view || !sender || sender !== personIn(view)) return
    sentSince.set(roomId, {personId: sender, at})
    lookAgain([roomId])
  }))
  onDispose(engine.onReceipts(news => {
    const [stale, heard] = [new Set<string>(), new Set<string>()]
    for (const {roomId, personId, eventId, at, threadId, isForAll} of news) {
      if (personId === userId) continue
      const there = told.get(placeOf(roomId, threadId)) ?? new Map<string, readonly ToldRead[]>()
      told.set(placeOf(roomId, threadId), there.set(personId, [...(there.get(personId) ?? []).filter(one => one.isForAll !== isForAll), {eventId, at, isForAll}]))
      heard.add(roomId)
      // Also if there's nothing to look for now, as when somebody else's message is the last one: it can be deleted.
      const view = viewOf(roomId)
      if (itemsIn(roomId).length || !view || personIn(view) !== null) stale.add(roomId)
    }
    heard.forEach(roomId => {
      keepTold(roomId)
      learnAgain(roomId)
    })
    lookAgain(stale)
  }))

  const of = (roomId: string, threadId: string | null, item: TimelineItemView): boolean | null => {
    if (!item.is_own || item.event_id === null) return null
    const view = viewOf(roomId)
    const personId = view ? personIn(view) : null
    if (personId === null) return null
    if (!hasArrived(item)) return false
    const upTo = [
      // What a thread is about is in the room and in the thread.
      threadId === null || threadId === item.event_id ? knownOf(roomId, personId).readUpTo : 0, inThreads.get(inThread(personId, roomId, threadId ?? item.event_id)) ?? 0,
    ]
    return Math.max(...upTo) >= item.timestamp
  }
  const isLastRead = (view: RoomListItemView, personId: string, eventId: string): boolean => {
    const roomId = view.room_id
    const item = itemsIn(roomId).find(({event_id}) => event_id === eventId)
    if (item) return of(roomId, repliesTo(item), item) ?? false
    const id = view.latest_event!.event_id!
    const {last, readUpTo: upTo} = knownOf(roomId, personId)
    if (last?.id === id && upTo >= last.at) return true
    look(roomId, id)
    return false
  }

  const summaries = new WeakMap<RoomSummary, RoomSummary>()
  return {
    /** Call with what a room or a thread has loaded, whenever that changes. */
    learn: (roomId: string, threadId: string | null, items: readonly TimelineItemView[]) => learn(roomId, threadId, items),
    /** For `Message.read`. */
    of,
    /** For `seenBy`. */
    told: (roomId: string, threadId: string | null): Told | undefined => told.get(placeOf(roomId, threadId)),
    /** `summary` has what was said last. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      const [personId, last] = [personIn(view), lastOf(view)]
      // Of a call, for example, the list has no words to mark.
      if (view.state !== 'joined' || personId === null || !last?.own || !view.latest_event?.event_id || !summary.preview) return summary
      const previewRead = isLastRead(view, personId, last.eventId)
      const before = summaries.get(summary)
      if (before?.previewRead === previewRead) return before
      const read = {...summary, previewRead}
      summaries.set(summary, read)
      return read
    },
  }
}

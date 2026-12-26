import type {Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message, RoomSummary} from './api'
import {createAssembler} from './assemble'
import {createChanges} from './changes'
import {eventIdOf, type ChatCore} from './core'
import {applyDiffs} from './diffs'
import {follow} from './follow'
import {createHistory} from './history'
import {toOutgoing} from './markdown'
import {toMessage, type OwnMessage} from './message'
import {safeMimeType} from './mimeType'
import {createNotifications} from './notifications'
import {createOutbox} from './outbox'
import {createPeople} from './people'
import {createReactions} from './reactions'
import {createReading, seenBy} from './reading'
import {createReplies} from './replies'
import {openTimeline, type Timeline} from './timeline'

const NOTIFY_MS = 200
/** Rooms kept up to date after leaving them, so going back is instant. */
const OPEN_ROOMS = 5

const toRoom = (room: RoomListItemView): RoomSummary => ({
  id: room.room_id,
  name: room.display_name,
  encrypted: !!room.encrypted,
  invited: room.state === 'invited',
  unread: room.counts.notifying,
  lastActivity: room.latest_event?.timestamp ?? 0,
  preview: room.latest_event?.body ?? '',
})

/** Rooms that were replaced stay: the engine doesn't say whether we're in the new one, and hiding
 *  the old one could hide its history for good. */
const isShown = (room: RoomListItemView) => (room.state === 'joined' || room.state === 'invited') && room.room_kind !== 'space'

/** The engine replaces an item when it changes, so one that is the same object has the same result. */
const remembered = <From extends object, To>(convert: (from: From) => To) => {
  const known = new WeakMap<From, To>()
  return (from: From): To => {
    if (!known.has(from)) known.set(from, convert(from))
    return known.get(from)!
  }
}

export const createEngineChat = (engine: Engine, session: {userId: string; deviceId: string}): ChatApi & {dispose(): void} => {
  const {rpc} = engine
  const listeners = new Set<() => void>()
  let version = 0
  /** What `messages` returned, until something in it changes. */
  const shown = new Map<string, {encrypted: boolean; messages: readonly Message[]}>()
  let scheduled: ReturnType<typeof setTimeout> | undefined
  let told: Promise<void> = Promise.resolve()
  let notifiedAt = 0

  // One sync brings many events. Collapse them into one render, without delaying a lone one,
  // such as your own message appearing.
  const changed = (messagesIn?: string): Promise<void> => {
    if (messagesIn) shown.delete(messagesIn)
    if (scheduled === undefined) told = new Promise(resolve => {
      scheduled = setTimeout(() => {
        scheduled = undefined
        notifiedAt = Date.now()
        version++
        listeners.forEach(listener => listener())
        resolve()
      }, Math.max(0, notifiedAt + NOTIFY_MS - Date.now()))
    })
    return told
  }

  const rooms: RoomListItemView[] = []
  let shownRooms: readonly RoomSummary[] | null = null
  let ready = false
  const open = new Map<string, Timeline>()
  const summary = remembered(toRoom)

  const stopListening = engine.onEvent(event => {
    // With nothing saved and no connection there's nothing to wait for.
    if (event.type !== 'sync_status' || event.state === 'syncing') return
    ready = true
    void changed()
  })

  const roomList = follow(engine, () => rpc.timeline.subscribeRoomList({}), () => {}, event => {
    if (event.type !== 'room_list_diff') return
    applyDiffs(rooms, event.diffs)
    shownRooms = null
    void changed()
  })
  roomList.started.catch(error => console.error('The room list didn’t load', error))

  const openRoom = (roomId: string): Timeline => {
    const known = open.get(roomId)
    if (known) {
      // Back to the end of the line, so that the room on screen is never the oldest.
      open.delete(roomId)
      open.set(roomId, known)
      return known
    }
    const room = openTimeline(engine, roomId, {kind: 'live'}, () => changed(roomId))
    open.set(roomId, room)
    // Not kept after a failure, so the next look at the room tries again.
    room.opened.catch(() => open.get(roomId) === room && open.delete(roomId))
    const [oldest] = open.keys()
    if (open.size > OPEN_ROOMS) {
      open.get(oldest)!.close()
      open.delete(oldest)
      readers.delete(oldest)
      shown.delete(oldest)
    }
    return room
  }

  const history = createHistory({engine, changed}, openRoom)
  const core: ChatCore = {
    engine, changed, ...session,
    item: ({roomId, id}) => history.read(roomId).items.find(([known]) => known === id)?.[1] ?? null,
    subscription: ({roomId, id}) => history.subscriptionOf(roomId, id),
  }
  const readers = new Map<string, {own: (item: TimelineItemView) => OwnMessage | null; assemble: ReturnType<typeof createAssembler>}>()
  const readerOf = (roomId: string) => {
    const reader = readers.get(roomId) ?? {own: remembered((item: TimelineItemView) => toMessage(item, roomId, session.userId)), assemble: createAssembler()}
    readers.set(roomId, reader)
    return reader
  }
  // Null means the engine doesn't know yet.
  const isEncrypted = (roomId: string) => rooms.find(({room_id}) => room_id === roomId)?.encrypted !== false
  const replies = createReplies(core, {
    isLoaded: (roomId, eventId) => history.idOf(roomId, eventId) !== undefined,
    read: (roomId, item) => readerOf(roomId).own(item),
    isEncrypted,
  })
  const reading = createReading(core, history, openRoom)

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    ready: () => ready || rooms.length > 0,
    rooms: () => shownRooms ??=
      rooms.filter(isShown).map(summary).sort((a, b) => Number(b.invited) - Number(a.invited) || b.lastActivity - a.lastActivity),
    room: roomId => {
      const room = rooms.find(({room_id}) => room_id === roomId)
      return room ? summary(room) : null
    },
    messages: roomId => {
      openRoom(roomId)
      const encrypted = isEncrypted(roomId)
      const before = shown.get(roomId)
      if (before?.encrypted === encrypted) return before.messages
      const {own, assemble} = readerOf(roomId)
      const {items} = history.read(roomId)
      const loaded = new Map(items.map(([, item]) => [item.event_id, item]))
      const seen = seenBy(items.map(([, item]) => item))
      const messages = assemble(items.flatMap(([id, item]) => {
        const message = own(item)
        return message ? {own: message, others: {id, replyTo: replies.quoteIn(roomId, item, loaded), seenBy: seen.get(item.event_id ?? '') ?? []}} : []
      }))
      shown.set(roomId, {encrypted, messages})
      return messages
    },
    sendText: async (roomId, text) => {
      const {replyTo} = text
      // The engine works out the thread and whom to notify by itself only for messages it has kept.
      const answer = replyTo ? {in_reply_to: eventIdOf(replyTo), thread_root: replyTo.inThread ? core.item(replyTo)?.thread_root : null} : {}
      const {mentions, ...outgoing} = toOutgoing(text)
      // Where it will appear.
      history.api.showNewest(roomId)
      await rpc.messages.send({room_id: roomId, ...outgoing, ...answer, mentions: replyTo && !replyTo.mine ? [...new Set([...mentions, replyTo.senderId])] : mentions})
    },
    sendFile: async (roomId, file) => {
      const details = {room_id: roomId, filename: file.name, mime: file.type || 'application/octet-stream'}
      await engine.sendAttachment(details, file)
    },
    join: async roomId => {
      await rpc.rooms.join({address: roomId, via: []})
    },
    media: async message => {
      const {source, mime} = message.content as {source?: unknown; mime?: string | null}
      if (typeof source !== 'string') throw new Error('This message has no file.')
      return new Blob([await engine.media(source)], {type: safeMimeType(mime)})
    },
    history: history.api,
    reading: reading.api,
    replies: replies.api,
    outbox: createOutbox(core),
    reactions: createReactions(core),
    changes: createChanges(core),
    people: createPeople(core),
    notifications: createNotifications(core),
    dispose: () => {
      stopListening()
      roomList.stop()
      reading.stop()
      open.forEach(timeline => timeline.close())
      clearTimeout(scheduled)
      listeners.clear()
    },
  }
}

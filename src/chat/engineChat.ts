import type {Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message, RoomSummary} from './api'
import {createAssembler} from './assemble'
import {createAttachments, fetchFile} from './attachments'
import {createChanges} from './changes'
import type {ChatCore} from './core'
import {applyDiffs} from './diffs'
import {createDrafts} from './drafts'
import {follow} from './follow'
import {createHistory} from './history'
import {createJoining} from './joining'
import {toOutgoing} from './markdown'
import {toMessage, type OwnMessage} from './message'
import {createNotifications} from './notifications'
import {createOutbox} from './outbox'
import {createPeople} from './people'
import {createPictures} from './pictures'
import {createPlaces} from './places'
import {createReactions} from './reactions'
import {createReading, seenBy} from './reading'
import {answerTo, createReplies} from './replies'
import {createMarks, isShown, toRoom} from './rooms'
import {createReminders} from './reminders'
import {createRoomExtensions} from './roomExtensions'
import {createRoomSettings} from './roomSettings'
import {createSearch} from './search'
import {createSpaces} from './spaces'
import {openTimeline, type Timeline} from './timeline'

const NOTIFY_MS = 200
/** Rooms kept up to date after leaving them, so going back is instant. */
const OPEN_ROOMS = 5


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
  const endings: (() => void)[] = []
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
    const room = openTimeline(engine, roomId, () => changed(roomId))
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

  const core: ChatCore = {
    engine, changed, ...session, rooms: () => rooms, onDispose: act => endings.push(act),
    // One that a draft kept is from an earlier page, where the engine counted from the start too.
    item: ({roomId, id, eventId}) => openRoom(roomId).items.find(item => (eventId === null ? item.id === id : item.event_id === eventId)) ?? null,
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
    isLoaded: (roomId, eventId) => openRoom(roomId).items.some(item => item.event_id === eventId),
    read: (roomId, item) => readerOf(roomId).own(item),
    isEncrypted,
  })
  const reading = createReading(core, openRoom, roomId => open.get(roomId))

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    ready: () => ready || rooms.length > 0,
    rooms: () => shownRooms ??= rooms.filter(isShown).map(summary),
    room: roomId => {
      const room = rooms.find(({room_id}) => room_id === roomId)
      return room && isShown(room) ? summary(room) : null
    },
    messages: roomId => {
      const {items} = openRoom(roomId)
      const encrypted = isEncrypted(roomId)
      const before = shown.get(roomId)
      if (before?.encrypted === encrypted) return before.messages
      const {own, assemble} = readerOf(roomId)
      const loaded = new Map(items.map(item => [item.event_id, item]))
      const seen = seenBy(items)
      const messages = assemble(items.flatMap(item => {
        const message = own(item)
        return message ? {own: message, others: {replyTo: replies.quoteIn(roomId, item, loaded), seenBy: seen.get(item.event_id ?? '') ?? []}} : []
      }))
      shown.set(roomId, {encrypted, messages})
      return messages
    },
    sendText: async (roomId, text) => {
      const {mentions, ...outgoing} = toOutgoing(text)
      await rpc.messages.send({room_id: roomId, ...outgoing, ...answerTo(core, text.replyTo, mentions)})
    },
    media: message => fetchFile(engine, message),
    attachments: createAttachments(core),
    places: createPlaces(core),
    history: createHistory(openRoom),
    reading: reading.api,
    drafts: createDrafts(session.userId),
    replies: replies.api,
    outbox: createOutbox(core),
    reactions: createReactions(core),
    reminders: createReminders(core),
    changes: createChanges(core),
    marks: createMarks(core),
    pictures: createPictures(core),
    people: createPeople(core),
    joining: createJoining(core),
    roomExtensions: createRoomExtensions(core),
    roomSettings: createRoomSettings(core),
    search: createSearch(core),
    spaces: createSpaces(core),
    notifications: createNotifications(core),
    dispose: () => {
      stopListening()
      roomList.stop()
      reading.stop()
      open.forEach(timeline => timeline.close())
      clearTimeout(scheduled)
      listeners.clear()
      endings.forEach(act => act())
    },
  }
}

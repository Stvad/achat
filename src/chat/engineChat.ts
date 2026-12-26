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
import {safeMimeType} from './mimeType'
import {createNotifications} from './notifications'
import {createOutbox, reasonNotSent} from './outbox'
import {createPeople} from './people'
import {createReactions, toReactions} from './reactions'
import {createReading, seenBy} from './reading'
import {createReplies} from './replies'
import {openTimeline, type Timeline} from './timeline'
import {toTrustIssue} from './trust'

const NOTIFY_MS = 200
/** Rooms kept up to date after leaving them, so going back is instant. */
const OPEN_ROOMS = 5

/** Null for what isn't a message, such as someone joining, or is gone. */
const describe = ({row, content}: TimelineItemView): Pick<Message, 'kind' | 'body'> | null => {
  switch (content.kind) {
    case 'message': return {kind: `m.${content.msgtype}`, body: content.body}
    case 'image':
    case 'video':
    case 'audio':
    case 'file': return {kind: `m.${content.kind}`, body: content.filename}
    case 'sticker': return {kind: 'm.sticker', body: content.body}
    case 'location': return {kind: 'm.location', body: content.body}
    case 'gallery': return {kind: 'gallery', body: content.body}
    case 'unable_to_decrypt': return {kind: 'undecryptable', body: ''}
    case 'redacted': return null
    // Saying that something is there beats a gap nobody notices.
    default: return row === 'message' ? {kind: 'unsupported', body: content.kind} : null
  }
}

const statusOf = ({send_state: state}: TimelineItemView): Message['status'] => {
  if (!state) return 'sent'
  return state.status === 'failed' && state.recoverable ? 'waiting' : state.status
}

/** The message a thread is about names itself as its root. */
const isInThread = ({thread_root, event_id}: TimelineItemView) => !!thread_root && thread_root !== event_id

/** Anyone can take any name, so where two people could be mixed up, the id tells them apart. */
const nameOf = (id: string, name: string | null, ambiguous: boolean) => (!name ? id : ambiguous ? `${name} (${id})` : name)

/** Everything about a message that it says itself. `createAssembler` adds what depends on others. */
export const toMessage = (item: TimelineItemView, roomId: string, me: string): Message | null => {
  const described = describe(item)
  const {caption, edited} = item.content as {caption?: string | null; edited?: boolean}
  if (!described || !item.sender) return null
  return {
    ...described, caption: caption ?? null, edited: !!edited, id: item.id, eventId: item.event_id, roomId,
    senderId: item.sender,
    senderName: nameOf(item.sender, item.sender_name, item.sender_name_ambiguous),
    mine: item.is_own,
    sentAt: item.timestamp,
    reactions: toReactions(item, me),
    replyTo: null,
    inThread: isInThread(item),
    seenBy: [],
    status: statusOf(item),
    notSentBecause: reasonNotSent(item),
    trustIssue: toTrustIssue(item.shield),
    content: item.content,
  }
}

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
  let scheduled: ReturnType<typeof setTimeout> | undefined
  let told: Promise<void> = Promise.resolve()
  let notifiedAt = 0

  // One sync brings many events. Collapse them into one render, without delaying a lone one,
  // such as your own message appearing.
  const changed = (): Promise<void> => {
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
    const room = openTimeline(engine, roomId, {kind: 'live'}, changed)
    open.set(roomId, room)
    // Not kept after a failure, so the next look at the room tries again.
    room.opened.catch(() => open.get(roomId) === room && open.delete(roomId))
    const [oldest] = open.keys()
    if (open.size > OPEN_ROOMS) {
      open.get(oldest)!.close()
      open.delete(oldest)
    }
    return room
  }

  const history = createHistory({engine, changed}, openRoom)
  const core: ChatCore = {
    engine, changed, ...session,
    item: ({roomId, id}) => history.read(roomId).items.find(([known]) => known === id)?.[1] ?? null,
    subscription: ({roomId, id}) => history.subscriptionOf(roomId, id),
  }
  const readers = new Map<string, {own: (item: TimelineItemView) => Message | null; assemble: ReturnType<typeof createAssembler>}>()
  const readerOf = (roomId: string) => {
    const reader = readers.get(roomId) ?? {own: remembered((item: TimelineItemView) => toMessage(item, roomId, session.userId)), assemble: createAssembler()}
    readers.set(roomId, reader)
    return reader
  }
  const isMessage = (item: TimelineItemView) => item.sender !== null && describe(item) !== null
  const replies = createReplies(core, {
    isLoaded: (roomId, eventId) => history.idOf(roomId, eventId) !== undefined,
    read: (roomId, item) => readerOf(roomId).own(item),
    // Null means the engine doesn't know yet.
    isEncrypted: roomId => rooms.find(({room_id}) => room_id === roomId)?.encrypted !== false,
  })
  const reading = createReading(core, history, openRoom, isMessage)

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
      const {own, assemble} = readerOf(roomId)
      const {items} = history.read(roomId)
      const loaded = new Map(items.map(([, item]) => [item.event_id, item]))
      const seen = seenBy(items.map(([, item]) => item), isMessage)
      return assemble(items.flatMap(([id, item]) => {
        const message = own(item)
        return message ? {own: message, others: {id, replyTo: replies.quoteIn(roomId, item, loaded), seenBy: seen.get(item.event_id ?? '') ?? []}} : []
      }))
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

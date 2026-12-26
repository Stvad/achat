import type {Engine} from '@/engine/engine'
import type {
  MessageShieldView, RoomListItemView, TimelineItemView,
} from '@/engine/generated/protocol'
import type {ChatApi, Message, RoomSummary} from './api'
import {createChanges} from './changes'
import type {ChatCore} from './core'
import {applyDiffs} from './diffs'
import {follow, type Followed} from './follow'
import {safeMimeType} from './mimeType'
import {createNotifications} from './notifications'
import {createOutbox, reasonNotSent} from './outbox'
import {createPeople} from './people'

const NOTIFY_MS = 200
const PAGE = 40
/** Rooms kept up to date after leaving them, so going back is instant. */
const OPEN_ROOMS = 5

const SHIELD_TEXT: Record<MessageShieldView['code'], string> = {
  authenticity_not_guaranteed: 'Restored from backup, so this device can’t confirm who sent it',
  unknown_device: 'Sent from an unknown or deleted device',
  unsigned_device: 'Sent from a device its owner hasn’t verified',
  unverified_identity: 'You haven’t verified this person',
  verification_violation: 'The sender’s identity changed since you verified it',
  mismatched_sender: 'The sender doesn’t match the device that encrypted this',
  sent_in_clear: 'Not encrypted',
}

export const toTrustIssue = (shield: MessageShieldView | null): Message['trustIssue'] => {
  // Nearly everyone is unverified, so saying it on every message would hide what matters.
  if (!shield || shield.code === 'unverified_identity') return null
  const text = SHIELD_TEXT[shield.code]
  // True of all history on a new device, so spelling it out on each message would only be noise.
  if (shield.code === 'authenticity_not_guaranteed') return {text, level: 'sign'}
  return {text, level: shield.critical ? 'warning' : 'note'}
}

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

/** Anyone can take any name, so where two people could be mixed up, the id tells them apart. */
const nameOf = (id: string, name: string | null, ambiguous: boolean) => (!name ? id : ambiguous ? `${name} (${id})` : name)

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
    reactions: item.reactions.map(({key, senders}) => ({key, count: senders.length, mine: senders.includes(me)})),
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

interface OpenRoom {
  items: TimelineItemView[]
  /** `items` as the chat API has them, until they change. */
  messages: readonly Message[] | null
  read: (item: TimelineItemView) => Message | null
  reachedStart: boolean
  timeline: Followed
}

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
  let notifiedAt = 0

  // One sync brings many events. Collapse them into one render, without delaying a lone one,
  // such as your own message appearing.
  const changed = () => {
    scheduled ??= setTimeout(() => {
      scheduled = undefined
      notifiedAt = Date.now()
      version++
      listeners.forEach(listener => listener())
    }, Math.max(0, notifiedAt + NOTIFY_MS - Date.now()))
  }

  const rooms: RoomListItemView[] = []
  let shownRooms: readonly RoomSummary[] | null = null
  let ready = false
  const open = new Map<string, OpenRoom>()
  const summary = remembered(toRoom)

  const stopListening = engine.onEvent(event => {
    // With nothing saved and no connection there's nothing to wait for.
    if (event.type !== 'sync_status' || event.state === 'syncing') return
    ready = true
    changed()
  })

  const roomList = follow(engine, () => rpc.timeline.subscribeRoomList({}), () => {}, event => {
    if (event.type !== 'room_list_diff') return
    applyDiffs(rooms, event.diffs)
    shownRooms = null
    changed()
  })
  roomList.started.catch(error => console.error('The room list didn’t load', error))

  const openRoom = (roomId: string): OpenRoom => {
    const known = open.get(roomId)
    if (known) {
      // Back to the end of the line, so that the room on screen is never the oldest.
      open.delete(roomId)
      open.set(roomId, known)
      return known
    }
    const timeline = follow(engine, () => rpc.timeline.subscribe({room_id: roomId, hidden_events: false}), ({items}) => {
      room.items.push(...items)
      room.messages = null
      changed()
    }, event => {
      if (event.type === 'timeline_diff') {
        applyDiffs(room.items, event.diffs)
        room.messages = null
      // Can turn false again: after a gap, the room restarts from its newest messages.
      } else if (event.type === 'timeline_pagination') room.reachedStart = event.reached_start
      else return
      changed()
    })
    const room: OpenRoom = {items: [], messages: null, read: remembered(item => toMessage(item, roomId, session.userId)), reachedStart: false, timeline}
    open.set(roomId, room)
    // Not kept after a failure, so the next look at the room tries again.
    timeline.started.catch(() => open.get(roomId) === room && open.delete(roomId))
    const [oldest] = open.keys()
    if (open.size > OPEN_ROOMS) {
      open.get(oldest)!.timeline.stop()
      open.delete(oldest)
    }
    return room
  }

  const core: ChatCore = {
    engine, changed, ...session,
    item: ({roomId, id}) => open.get(roomId)?.items.find(item => item.id === id) ?? null,
  }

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
      const room = openRoom(roomId)
      return room.messages ??= room.items.flatMap(item => room.read(item) ?? [])
    },
    hasOlder: roomId => !open.get(roomId)?.reachedStart,
    loadOlder: async roomId => {
      const room = openRoom(roomId)
      const subscription = await room.timeline.started
      const {reached_end} = await rpc.timeline.paginate({subscription, direction: 'backward', count: PAGE})
      room.reachedStart = reached_end
      changed()
    },
    sendText: async (roomId, {body}) => {
      await rpc.messages.send({room_id: roomId, body})
    },
    sendFile: async (roomId, file) => {
      const details = {room_id: roomId, filename: file.name, mime: file.type || 'application/octet-stream'}
      await engine.sendAttachment(details, file)
    },
    markRead: async roomId => {
      await rpc.timeline.markRead({room_id: roomId})
    },
    join: async roomId => {
      await rpc.rooms.join({address: roomId, via: []})
    },
    media: async message => {
      const {source, mime} = message.content as {source?: unknown; mime?: string | null}
      if (typeof source !== 'string') throw new Error('This message has no file.')
      return new Blob([await engine.media(source)], {type: safeMimeType(mime)})
    },
    outbox: createOutbox(core),
    changes: createChanges(core),
    people: createPeople(core),
    notifications: createNotifications(core),
    dispose: () => {
      stopListening()
      roomList.stop()
      open.forEach(({timeline}) => timeline.stop())
      clearTimeout(scheduled)
      listeners.clear()
    },
  }
}

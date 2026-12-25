import {
  ClientEvent, Direction, EventStatus, KnownMembership, MatrixEventEvent, MsgType, NotificationCountType, RoomEvent, RoomStateEvent,
  type MatrixClient, type MatrixEvent, type Room,
} from 'matrix-js-sdk'
import {EventShieldColour, EventShieldReason, type EventEncryptionInfo} from 'matrix-js-sdk/lib/crypto-api'
import type {RoomMessageEventContent} from 'matrix-js-sdk/lib/types'
import {downloadMedia, encryptAttachment} from '@/matrix/media'
import type {ChatApi, Message, Reaction, RoomSummary} from './api'
import {createReuser} from './reuse'

const isReplacement = (event: MatrixEvent) => event.getRelation()?.rel_type === 'm.replace'

const messageKind = (event: MatrixEvent): string | null => {
  if (event.isRedacted() || isReplacement(event)) return null
  if (event.isDecryptionFailure()) return 'undecryptable'
  if (event.getType() === 'm.sticker') return 'm.sticker'
  if (event.getType() !== 'm.room.message') return null
  const {msgtype} = event.getContent()
  return typeof msgtype === 'string' ? msgtype : null
}

const bodyOf = (event: MatrixEvent): string => {
  const {body} = event.getContent()
  return typeof body === 'string' ? body : ''
}

const statusOf = (event: MatrixEvent): Message['status'] => {
  if (event.status === null || event.status === EventStatus.SENT) return 'sent'
  return event.status === EventStatus.NOT_SENT ? 'failed' : 'sending'
}

const reactionsTo = (room: Room, eventId: string, me: string): Reaction[] =>
  (room.relations.getChildEventsForEvent(eventId, 'm.annotation', 'm.reaction')?.getSortedAnnotationsByKey() ?? [])
    .map(([key, events]) => ({key, count: events.size, mine: [...events].some(event => event.getSender() === me)}))
    .filter(reaction => reaction.count > 0)

type TrustIssue = Message['trustIssue']

const SHIELD_TEXT: Partial<Record<EventShieldReason, string>> = {
  [EventShieldReason.UNSIGNED_DEVICE]: 'Sent from a device its owner hasn’t verified',
  [EventShieldReason.UNKNOWN_DEVICE]: 'Sent from an unknown or deleted device',
  [EventShieldReason.VERIFICATION_VIOLATION]: 'The sender’s identity changed since you verified it',
  [EventShieldReason.MISMATCHED_SENDER]: 'The sender doesn’t match the device that encrypted this',
  [EventShieldReason.AUTHENTICITY_NOT_GUARANTEED]: 'Restored from backup, sender not confirmed',
}

const shieldIssue = (info: EventEncryptionInfo | null): TrustIssue => {
  if (!info || info.shieldColour === EventShieldColour.NONE) return null
  const text = (info.shieldReason !== null && SHIELD_TEXT[info.shieldReason]) || 'The sender can’t be confirmed'
  return {text, severe: info.shieldColour === EventShieldColour.RED}
}

/** The homeserver can put readable events into an encrypted room, claiming any sender. It
 *  also picks their timestamps, so one that seems to predate encryption still gets a label. */
const clearTextIssue = (room: Room, event: MatrixEvent): TrustIssue => {
  if (event.isEncrypted() || event.status !== null) return null
  const enabled = room.currentState.getStateEvents('m.room.encryption', '')
  return enabled ? {text: 'Not encrypted', severe: event.getTs() >= enabled.getTs()} : null
}

const toMessage = (room: Room, event: MatrixEvent, me: string, trustIssue: TrustIssue): Message | null => {
  const kind = messageKind(event)
  const id = event.getId()
  const senderId = event.getSender()
  if (!kind || !id || !senderId) return null
  return {
    id, roomId: room.roomId, senderId, kind,
    senderName: event.sender?.name ?? senderId,
    mine: senderId === me,
    sentAt: event.getTs(),
    body: bodyOf(event),
    edited: !!event.replacingEvent(),
    reactions: reactionsTo(room, id, me),
    status: statusOf(event),
    trustIssue,
    content: event.getContent(),
  }
}

const msgtypeFor = (mime: string) =>
  mime.startsWith('image/') ? MsgType.Image : mime.startsWith('audio/') ? MsgType.Audio : mime.startsWith('video/') ? MsgType.Video : MsgType.File

const NOTIFY_MS = 200

export const createMatrixChat = (client: MatrixClient): ChatApi & {dispose(): void} => {
  const me = client.getSafeUserId()
  const listeners = new Set<() => void>()
  let version = 0
  let scheduled: ReturnType<typeof setTimeout> | undefined
  let notifiedAt = 0

  // A sync response fires hundreds of SDK events. Collapse them into one render, without
  // delaying a lone one, such as your own message appearing.
  const changed = () => {
    scheduled ??= setTimeout(() => {
      scheduled = undefined
      notifiedAt = Date.now()
      version++
      listeners.forEach(listener => listener())
    }, Math.max(0, notifiedAt + NOTIFY_MS - Date.now()))
  }

  const clientEvents = [
    ClientEvent.Room, ClientEvent.DeleteRoom, ClientEvent.Sync, RoomEvent.Timeline, RoomEvent.TimelineReset, RoomEvent.LocalEchoUpdated, RoomEvent.Name,
    RoomEvent.Receipt, RoomEvent.MyMembership, RoomEvent.Redaction, RoomStateEvent.Members,
    MatrixEventEvent.Decrypted, MatrixEventEvent.Replaced,
  ] as const
  clientEvents.forEach(event => client.on(event, changed))

  const requireRoom = (roomId: string): Room => {
    const room = client.getRoom(roomId)
    if (!room) throw new Error('That room isn’t loaded.')
    return room
  }

  const shields = new WeakMap<MatrixEvent, TrustIssue>()
  const trustIssueOf = (room: Room, original: MatrixEvent): TrustIssue => {
    const event = original.replacingEvent() ?? original // judge the version being shown
    const clear = clearTextIssue(room, event)
    if (clear) return clear
    if (!event.isEncrypted() || event.isDecryptionFailure() || event.isBeingDecrypted()) return null
    if (!shields.has(event)) {
      shields.set(event, null)
      void client.getCrypto()?.getEncryptionInfoForEvent(event).then(info => {
        const issue = shieldIssue(info)
        shields.set(event, issue)
        if (issue) changed()
      })
    }
    return shields.get(event) ?? null
  }

  const visibleMessages = (room: Room): Message[] =>
    [...room.getLiveTimeline().getEvents(), ...room.getPendingEvents()]
      .flatMap(event => (messageKind(event) && toMessage(room, event, me, trustIssueOf(room, event))) || [])

  const summarize = (room: Room): RoomSummary => {
    const last = room.getLiveTimeline().getEvents().findLast(event => messageKind(event))
    return {
      id: room.roomId,
      name: room.name,
      encrypted: room.hasEncryptionStateEvent(),
      invited: room.getMyMembership() === KnownMembership.Invite,
      unread: room.getUnreadNotificationCount(NotificationCountType.Total),
      lastActivity: last?.getTs() ?? room.getLastActiveTimestamp(),
      preview: !last ? '' : last.isDecryptionFailure() ? 'Encrypted message' : bodyOf(last),
    }
  }

  const upload = async (room: Room, file: File) => {
    // The crypto store remembers that a room was encrypted even if the server stops saying so.
    const encrypted = room.hasEncryptionStateEvent() || (await client.getCrypto()!.isEncryptionEnabledInRoom(room.roomId))
    if (!encrypted) return {url: (await client.uploadContent(file, {type: file.type})).content_uri}
    const {data, file: secrets} = await encryptAttachment(await file.arrayBuffer())
    // The server only learns that some bytes were uploaded, not the name or type.
    const {content_uri} = await client.uploadContent(new Blob([data]), {type: 'application/octet-stream', includeFilename: false})
    return {file: {...secrets, url: content_uri}}
  }

  const reuseRooms = createReuser<RoomSummary>()
  const reuseMessages = new Map<string, ReturnType<typeof createReuser<Message>>>()

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    rooms: () => reuseRooms(
      client.getVisibleRooms()
        .filter(room => !room.isSpaceRoom() && [KnownMembership.Join, KnownMembership.Invite].includes(room.getMyMembership() as KnownMembership))
        .map(summarize)
        .sort((a, b) => Number(b.invited) - Number(a.invited) || b.lastActivity - a.lastActivity)),
    room: roomId => {
      const room = client.getRoom(roomId)
      return room && summarize(room)
    },
    messages: roomId => {
      const room = client.getRoom(roomId)
      if (!room) return []
      const reuse = reuseMessages.get(roomId) ?? createReuser<Message>()
      reuseMessages.set(roomId, reuse)
      return reuse(visibleMessages(room))
    },
    loadOlder: async roomId => {
      const room = requireRoom(roomId)
      await client.scrollback(room, 40)
      return room.getLiveTimeline().getPaginationToken(Direction.Backward) !== null
    },
    sendText: async (roomId, body) => {
      await client.sendTextMessage(roomId, body)
    },
    sendFile: async (roomId, file) => {
      const source = await upload(requireRoom(roomId), file)
      await client.sendMessage(roomId, {
        msgtype: msgtypeFor(file.type), body: file.name, filename: file.name, info: {mimetype: file.type, size: file.size}, ...source,
      } as RoomMessageEventContent)
    },
    markRead: async roomId => {
      const last = requireRoom(roomId).getLiveTimeline().getEvents().at(-1)
      if (last) await client.sendReadReceipt(last)
    },
    join: async roomId => {
      await client.joinRoom(roomId)
    },
    media: message => downloadMedia(client, message.content),
    dispose: () => {
      clientEvents.forEach(event => client.off(event, changed))
      clearTimeout(scheduled)
      listeners.clear()
    },
  }
}

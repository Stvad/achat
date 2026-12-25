import {
  ClientEvent, Direction, EventStatus, KnownMembership, MatrixEventEvent, MsgType, NotificationCountType, RoomEvent, RoomStateEvent,
  type MatrixClient, type MatrixEvent, type Room,
} from 'matrix-js-sdk'
import type {RoomMessageEventContent} from 'matrix-js-sdk/lib/types'
import {downloadMedia, encryptAttachment} from '@/matrix/media'
import type {ChatApi, Message, Reaction, RoomSummary} from './api'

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

const toMessage = (room: Room, event: MatrixEvent, me: string): Message | null => {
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
    content: event.getContent(),
  }
}

const msgtypeFor = (mime: string) =>
  mime.startsWith('image/') ? MsgType.Image : mime.startsWith('audio/') ? MsgType.Audio : mime.startsWith('video/') ? MsgType.Video : MsgType.File

const NOTIFY_MS = 50

export const createMatrixChat = (client: MatrixClient): ChatApi & {dispose(): void} => {
  const me = client.getSafeUserId()
  const listeners = new Set<() => void>()
  let version = 0
  let scheduled: ReturnType<typeof setTimeout> | undefined

  // A sync response fires hundreds of SDK events. Collapse them into one render.
  const changed = () => {
    scheduled ??= setTimeout(() => {
      scheduled = undefined
      version++
      listeners.forEach(listener => listener())
    }, NOTIFY_MS)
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

  const visibleMessages = (room: Room): Message[] =>
    [...room.getLiveTimeline().getEvents(), ...room.getPendingEvents()].flatMap(event => toMessage(room, event, me) ?? [])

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
    if (!room.hasEncryptionStateEvent()) return {url: (await client.uploadContent(file, {type: file.type})).content_uri}
    const {data, file: secrets} = await encryptAttachment(await file.arrayBuffer())
    // The server only learns that some bytes were uploaded, not the name or type.
    const {content_uri} = await client.uploadContent(new Blob([data]), {type: 'application/octet-stream', includeFilename: false})
    return {file: {...secrets, url: content_uri}}
  }

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    rooms: () =>
      client.getVisibleRooms()
        .filter(room => !room.isSpaceRoom() && [KnownMembership.Join, KnownMembership.Invite].includes(room.getMyMembership() as KnownMembership))
        .map(summarize)
        .sort((a, b) => Number(b.invited) - Number(a.invited) || b.lastActivity - a.lastActivity),
    room: roomId => {
      const room = client.getRoom(roomId)
      return room && summarize(room)
    },
    messages: roomId => {
      const room = client.getRoom(roomId)
      return room ? visibleMessages(room) : []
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

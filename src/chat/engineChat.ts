import type {Engine} from '@/engine/engine'
import type {
  MessageShieldView, RoomListItemView, RoomListOptionsView, SubscriptionId, TimelineItemContentView, TimelineItemView,
} from '@/engine/generated/protocol'
import type {ChatApi, Message, RoomSummary} from './api'
import {createChanges} from './changes'
import type {ChatCore} from './core'
import {applyDiffs} from './diffs'
import {safeMimeType} from './mimeType'
import {createPeople} from './people'
import {createReuser} from './reuse'

const NOTIFY_MS = 200
const PAGE = 40
/** Rooms kept up to date after leaving them, so going back is instant. */
const OPEN_ROOMS = 5
const PUSH_APP = 'dev.achat.web'

const ROOM_LIST: RoomListOptionsView = {
  room_sort: 'recent', direct_sort: 'recent', space_sort: 'canonical', space_sorts: {}, ungrouped_favourites: [], subspace_depth: 0,
  badge_default_direct: 'all', badge_default_group: 'all', quiet_rooms: [], shown_rooms: [],
}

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

/** Kind, text and whether it was edited. Null for what isn't a message, such as someone joining. */
const describe = (content: TimelineItemContentView): Pick<Message, 'kind' | 'body' | 'edited'> | null => {
  switch (content.kind) {
    case 'message': return {kind: `m.${content.msgtype}`, body: content.body, edited: content.edited}
    case 'image':
    case 'video':
    case 'audio':
    case 'file': return {kind: `m.${content.kind}`, body: content.filename, edited: content.edited}
    case 'sticker': return {kind: 'm.sticker', body: content.body, edited: false}
    case 'location': return {kind: 'm.location', body: content.body, edited: false}
    case 'gallery': return {kind: 'gallery', body: content.body, edited: false}
    case 'unable_to_decrypt': return {kind: 'undecryptable', body: '', edited: false}
    default: return null
  }
}

const statusOf = ({send_state: state}: TimelineItemView): Message['status'] => {
  if (!state) return 'sent'
  return state.status === 'failed' && state.recoverable ? 'waiting' : state.status
}

export const toMessage = (item: TimelineItemView, roomId: string, me: string): Message | null => {
  const described = describe(item.content)
  if (!described || !item.sender) return null
  return {
    ...described, id: item.id, roomId,
    senderId: item.sender,
    senderName: item.sender_name ?? item.sender,
    mine: item.is_own,
    sentAt: item.timestamp,
    reactions: item.reactions.map(({key, senders}) => ({key, count: senders.length, mine: senders.includes(me)})),
    status: statusOf(item),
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

const isShown = (room: RoomListItemView) =>
  (room.state === 'joined' || room.state === 'invited') && !room.is_tombstoned && room.room_kind !== 'space'

interface OpenRoom {
  subscription: SubscriptionId | null
  items: TimelineItemView[]
  reachedStart: boolean
  /** Resolves once the first messages are in. */
  opened: Promise<void>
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
  let roomList: SubscriptionId | null = null
  let ready = false
  const open = new Map<string, OpenRoom>()
  // Changes can arrive before the answer that names their subscription.
  const early = new Map<SubscriptionId, (() => void)[]>()

  const listFor = (subscription: SubscriptionId): OpenRoom | undefined => [...open.values()].find(room => room.subscription === subscription)
  const whenKnown = (subscription: SubscriptionId, act: () => void) => {
    if (subscription === roomList || listFor(subscription)) act()
    else early.set(subscription, [...(early.get(subscription) ?? []), act])
  }
  const catchUp = (subscription: SubscriptionId) => {
    early.get(subscription)?.forEach(act => act())
    early.delete(subscription)
  }

  const stopListening = engine.onEvent(event => {
    switch (event.type) {
      case 'room_list_diff':
        return whenKnown(event.subscription, () => {
          applyDiffs(rooms, event.diffs)
          changed()
        })
      case 'timeline_diff':
        return whenKnown(event.subscription, () => {
          applyDiffs(listFor(event.subscription)!.items, event.diffs)
          changed()
        })
      case 'timeline_pagination':
        return whenKnown(event.subscription, () => {
          // Can turn false again: after a gap, the room restarts from its newest messages.
          listFor(event.subscription)!.reachedStart = event.reached_start
          changed()
        })
      case 'sync_status':
        // With nothing saved and no connection there's nothing to wait for.
        if (event.state !== 'syncing') {
          ready = true
          changed()
        }
    }
  })

  void rpc.timeline.subscribeRoomList({options: ROOM_LIST}).then(answer => {
    rooms.push(...answer.rooms)
    roomList = answer.subscription
    catchUp(answer.subscription)
    changed()
  }, error => console.error('The room list didn’t load', error))

  const close = (roomId: string) => {
    const room = open.get(roomId)
    open.delete(roomId)
    void room?.opened.then(() => room.subscription !== null && rpc.timeline.unsubscribe({subscription: room.subscription})).catch(() => {})
  }

  const openRoom = (roomId: string): OpenRoom => {
    const known = open.get(roomId)
    if (known) return known
    const room: OpenRoom = {subscription: null, items: [], reachedStart: false, opened: Promise.resolve()}
    open.set(roomId, room)
    room.opened = rpc.timeline.subscribe({room_id: roomId, hidden_events: false}).then(answer => {
      room.items.push(...answer.items)
      room.subscription = answer.subscription
      catchUp(answer.subscription)
      changed()
    })
    // Not kept after a failure, so the next look at the room tries again.
    room.opened.catch(() => open.get(roomId) === room && open.delete(roomId))
    const [oldest] = open.keys()
    if (open.size > OPEN_ROOMS) close(oldest)
    return room
  }

  const core: ChatCore = {
    engine, changed, userId: session.userId,
    item: ({roomId, id}) => open.get(roomId)?.items.find(item => item.id === id) ?? null,
  }
  const reuseRooms = createReuser<RoomSummary>()
  const reusers = new Map<string, ReturnType<typeof createReuser<Message>>>()

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    ready: () => ready || rooms.length > 0,
    rooms: () => reuseRooms(
      rooms.filter(isShown).map(toRoom).sort((a, b) => Number(b.invited) - Number(a.invited) || b.lastActivity - a.lastActivity)),
    room: roomId => {
      const room = rooms.find(({room_id}) => room_id === roomId)
      return room ? toRoom(room) : null
    },
    messages: roomId => {
      const reuse = reusers.get(roomId) ?? createReuser<Message>()
      reusers.set(roomId, reuse)
      return reuse(openRoom(roomId).items.flatMap(item => toMessage(item, roomId, session.userId) ?? []))
    },
    hasOlder: roomId => !open.get(roomId)?.reachedStart,
    loadOlder: async roomId => {
      const room = openRoom(roomId)
      await room.opened
      const {reached_end} = await rpc.timeline.paginate({subscription: room.subscription!, direction: 'backward', count: PAGE})
      room.reachedStart = reached_end
      changed()
    },
    sendText: async (roomId, body) => {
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
    changes: createChanges(core),
    people: createPeople(core),
    notifications: {
      session: session.deviceId,
      register: async ({endpoint, key, auth}) => {
        await rpc.push.setPusher({pusher: {
          pushkey: key, app_id: PUSH_APP, url: `https://${location.host}/_matrix/push/v1/notify`, device_display_name: 'achat',
          web_push: {endpoint, p256dh: key, auth}, event_id_only: true, append: false,
        }})
      },
      unregister: async key => {
        await rpc.push.removePusher({pushkey: key, app_id: PUSH_APP})
      },
      isRegistered: async key => (await rpc.push.webPushers()).some(({app_id, pushkey}) => app_id === PUSH_APP && pushkey === key),
    },
    dispose: () => {
      stopListening()
      clearTimeout(scheduled)
      listeners.clear()
    },
  }
}

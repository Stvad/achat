import type {LatestEventKind, LatestEventView, NotificationModeView, RoomListItemView} from '@/engine/generated/protocol'
import type {ChatApi, NotifyMode, RoomSummary} from './api'
import type {ChatCore} from './core'
import {placeWords} from './places'
import {possibleTime} from './time'

const NOTIFY: Record<NotificationModeView, NotifyMode> = {all: 'all', mentions: 'mentions', mute: 'none'}
const ENGINE_MODE: Record<NotifyMode, NotificationModeView> = {all: 'all', mentions: 'mentions', none: 'mute'}

const KIND_NAME: Record<Exclude<LatestEventKind, 'text'>, string> = {
  image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', file: 'File', sticker: 'Sticker', location: 'Location', poll: 'Poll',
}

const toPreview = ({kind, body, own, sender_label}: LatestEventView): string => {
  const words = kind === 'location' ? placeWords(body) : body
  const what = kind === 'text' ? body : [KIND_NAME[kind], words].filter(Boolean).join(': ')
  const who = own ? 'You' : sender_label
  return who && what ? `${who}: ${what}` : what
}

/** Rooms that were replaced stay: the engine doesn't say whether we're in the new one, and hiding
 *  the old one could hide its history for good. */
export const isShown = (room: RoomListItemView) => (room.state === 'joined' || room.state === 'invited') && room.room_kind !== 'space'

/** The other person in a direct chat of two. */
export const personIn = ({is_direct, direct_targets: [id, ...others]}: RoomListItemView): string | null => (is_direct && id && !others.length ? id : null)

/** Right after signing in the engine lists rooms before it knows their names, and then calls them this or by their id. */
const STAND_IN = /^(Empty Room$|!)/
const nameOf = ({display_name: name, encrypted, state}: RoomListItemView): string => (state === 'joined' && encrypted === null && STAND_IN.test(name) ? 'Loading…' : name)

export const toRoom = (room: RoomListItemView): RoomSummary => ({
  id: room.room_id,
  name: nameOf(room),
  encrypted: room.encrypted,
  invited: room.state === 'invited',
  direct: room.is_direct,
  personId: personIn(room),
  picture: room.display_avatar_url,
  topic: room.topic_preview ?? '',
  unread: room.counts.notifying,
  unreadInRoom: room.counts.notifying, // src/chat/threadNews.ts adds the others to `unread`
  mentions: room.counts.highlight,
  quietNews: room.unread > 0, // `counts` leaves out what the room's setting silences
  newInThreads: 0, // src/chat/threadNews.ts knows them
  markedUnread: room.counts.marked,
  notify: NOTIFY[room.notification.room ?? room.notification.default],
  favourite: room.tags.includes('favourite'),
  lowPriority: room.tags.includes('low_priority'),
  lastActivity: possibleTime(room.latest_event?.timestamp ?? 0),
  preview: room.latest_event ? toPreview(room.latest_event) : '',
  previewIsNew: room.unread > 0 && room.latest_event?.own === false, // and what's new in threads, as above
  unsent: room.latest_event?.sending === true,
})

export const createMarks = ({engine: {rpc}, rooms}: ChatCore): ChatApi['marks'] => ({
  unread: async roomId => {
    await rpc.timeline.markUnread({room_id: roomId})
  },
  favourite: async (roomId, on) => {
    // One room can't be both at the top and at the bottom.
    if (on) await rpc.rooms.setTag({room_id: roomId, tag: 'low_priority', set: false})
    await rpc.rooms.setTag({room_id: roomId, tag: 'favourite', set: on})
  },
  lowPriority: async (roomId, on) => {
    if (on) await rpc.rooms.setTag({room_id: roomId, tag: 'favourite', set: false})
    await rpc.rooms.setTag({room_id: roomId, tag: 'low_priority', set: on})
  },
  notify: async (roomId, mode) => {
    const usual = rooms().find(({room_id}) => room_id === roomId)?.notification.default
    const wanted = mode !== 'on' ? ENGINE_MODE[mode] : usual === 'mute' ? 'all' : null // null follows the account
    await rpc.notifications.setRoomNotificationMode({room_id: roomId, mode: wanted})
  },
})

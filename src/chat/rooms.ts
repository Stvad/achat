import type {LatestEventView, NotificationModeView, RoomListItemView} from '@/engine/generated/protocol'
import type {ChatApi, NotifyMode, RoomSummary} from './api'
import type {ChatCore} from './core'
import {placeWords} from './places'
import {possibleTime} from './time'
import {markUnreadFrom} from './unreadFrom'
import {KIND_NAME} from './words'

const NOTIFY: Record<NotificationModeView, NotifyMode> = {all: 'all', mentions: 'mentions', mute: 'none'}
const ENGINE_MODE: Record<NotifyMode, NotificationModeView> = {all: 'all', mentions: 'mentions', none: 'mute'}

/** `isAlone`: in a chat with one person. */
export const toPreview = ({kind, body, own, sender_label}: Pick<LatestEventView, 'kind' | 'body' | 'own' | 'sender_label'>, {byExtension = false, isAlone = false} = {}): string => {
  const words = kind === 'location' ? placeWords(body) : body
  const what = kind === 'text' ? body : [KIND_NAME[kind], words].filter(Boolean).join(': ')
  // In a chat with one person, `previewRead` marks what's one's own, unless it wasn't sent. An extension's answer is named all the same: nobody typed that.
  const person = !own ? sender_label : isAlone && !byExtension ? null : 'You'
  const who = !byExtension ? person : person ? `${person} (extension)` : 'Extension'
  return who && what ? `${who}: ${what}` : what
}

/** Rooms that were replaced are among them: the old messages are only there. `leftBehind` says which the list can do without. */
export const isShown = (room: RoomListItemView) => (room.state === 'joined' || room.state === 'invited') && room.room_kind !== 'space'

/** The other person in a direct chat of two. */
export const personIn = ({is_direct, direct_targets: [id, ...others]}: RoomListItemView): string | null => (is_direct && id && !others.length ? id : null)

/** Right after signing in the engine lists rooms before it knows their names, and then calls them this or by their id. */
const STAND_IN = /^(Empty Room$|!)/
/** After that, only a room without a name in which nobody else is or was. */
export const isNameless = ({name}: RoomListItemView): boolean => name === 'Empty Room'
const nameOf = ({display_name: name, encrypted, state}: RoomListItemView): string => (state === 'joined' && encrypted === null && STAND_IN.test(name) ? 'Loading…' : name)

const NONE: readonly never[] = []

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
  unreadReactions: NONE, // src/chat/unreadReactions.ts takes them out of both
  newReaction: null, // src/chat/newReactions.ts knows it
  mentions: room.counts.highlight,
  quietNews: room.unread > 0, // `counts` leaves out what the room's setting silences
  newOnlyInThreads: 0, // src/chat/threadNews.ts knows them
  newInThreadsMayBeFewer: false,
  markedUnread: room.counts.marked,
  notify: NOTIFY[room.notification.room ?? room.notification.default],
  favourite: room.tags.includes('favourite'),
  lowPriority: room.tags.includes('low_priority'),
  lastActivity: possibleTime(room.latest_event?.timestamp ?? 0),
  preview: room.latest_event ? toPreview(room.latest_event, {isAlone: personIn(room) !== null && !room.latest_event.failed}) : '',
  previewRead: null, // src/chat/reached.ts knows it
  lastEventId: room.latest_event?.event_id ?? null,
  unsent: room.latest_event?.failed ? 'failed' : room.latest_event?.sending ? 'waits' : null,
  replaced: room.is_tombstoned === true,
  leftBehind: false, // src/chat/replaced.ts knows, and also this:
  sentTooLate: false,
})

export const createMarks = ({engine, engine: {rpc}, rooms}: ChatCore): ChatApi['marks'] => ({
  unread: async (roomId, from) => {
    if (from === undefined) await rpc.timeline.markUnread({room_id: roomId})
    else await markUnreadFrom(engine, roomId, from)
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
    const room = rooms().find(({room_id}) => room_id === roomId)
    const usual = room?.notification.default
    const turnedOn = async () => {
      if (usual === 'mute') return 'all'
      // The server counts a direct chat with more than two in it as a group, such as one with the helpers of a bridge.
      const its = room?.is_direct ? (await rpc.notifications.defaultModes()).direct : usual
      return its === usual ? null : its // null follows the account
    }
    const wanted = mode === 'on' ? await turnedOn() : ENGINE_MODE[mode]
    await rpc.notifications.setRoomNotificationMode({room_id: roomId, mode: wanted})
  },
})

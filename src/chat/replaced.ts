import type {RoomListItemView} from '@/engine/generated/protocol'
import {ROOM_ID} from './address'
import type {ChatApi, Person, Replacement, RoomSummary} from './api'
import {isClosed, remembered, type ChatCore} from './core'
import {toPerson} from './people'

const PERSON_ID = /^@[^\s:]+:(\S+)$/
const LONGEST_ID = 255

/** Not an address like `#lake:x.org`: whoever has that could let it lead elsewhere later. */
const roomIn = (id: unknown): string | null => (typeof id === 'string' && id.length <= LONGEST_ID && ROOM_ID.test(id) ? id : null)
const fields = (value: unknown): Record<string, unknown> => Object(value) as Record<string, unknown>

interface Closing {
  next: Replacement['next']
  by: Person
}
/** What's in the engine's memory about a room. It's read again once the engine says anything new of the room, and until
 *  that's there the last answer counts. */
const lookedUp = <Answer extends object>(look: (roomId: string, tell: (answer: Answer) => void) => Promise<void>, changed: () => void) => {
  const known = new Map<string, {room: RoomListItemView; answer: Answer | null}>()
  return (room: RoomListItemView): Answer | null => {
    const id = room.room_id
    const before = known.get(id)
    if (before?.room === room) return before.answer
    const now = {room, answer: before?.answer ?? null}
    known.set(id, now)
    look(id, answer => {
      if (known.get(id) !== now || JSON.stringify(answer) === JSON.stringify(now.answer)) return
      now.answer = answer
      changed()
    }).catch(error => console.warn('Where a closed room goes on couldn’t be read', error))
    return now.answer
  }
}

/** `changed` is called when the summaries of rooms may be different, too. */
export const createReplaced = ({engine: {rpc}, userId, rooms}: ChatCore, changed: () => void): ChatApi['replaced'] & {
  /** Throws if it's closed. An admin's message would get there, and nobody would read it. */
  checkIsOpen(roomId: string): void
  addTo(room: RoomListItemView, summary: RoomSummary): RoomSummary
} => {
  const closingOf = lookedUp<Closing>(async (roomId, tell) => {
    const [closing] = (await rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.tombstone', state_key: ''})).map(fields)
    const by = typeof closing?.sender === 'string' ? closing.sender : ''
    const server = PERSON_ID.exec(by)?.[1]
    if (!server) return
    const address = roomIn(fields(closing.content).replacement_room)
    const servers = address ? await rpc.rooms.upgradeServers({room_id: roomId}).catch(() => []) : []
    const next = address && address !== roomId ? {address, via: [...new Set([server, ...servers])]} : null
    tell({next, by: toPerson({user_id: by}, userId)})
    // This can ask the server, so it doesn't hold up the rest.
    tell({next, by: toPerson(await rpc.members.member({room_id: roomId, user_id: by}).catch(() => null) ?? {user_id: by}, userId)})
  }, changed)
  /** `room` is null for one that names none. */
  const beforeOf = lookedUp<{room: string | null}>(async (roomId, tell) => {
    const created = fields(await rpc.room_state.event({room_id: roomId, event_type: 'm.room.create', state_key: ''}))
    tell({room: roomIn(fields(created.predecessor).room_id)})
  }, changed)

  const joined = (roomId: string | undefined) => rooms().find(room => room.room_id === roomId && room.state === 'joined' && room.room_kind !== 'space')
  /** Any room can name any other, as the one it replaces or the one that replaces it. Only if both do, it's true. */
  const confirmedNext = (room: RoomListItemView): RoomListItemView | undefined => {
    const next = room.is_tombstoned ? joined(closingOf(room)?.next?.address) : undefined
    return next && beforeOf(next)?.room === room.room_id ? next : undefined
  }
  /** Only if it leads to a room that's open, or rooms that name each other in a circle would all be gone. Each names only one
   *  before it, so a circle leads back to where this began. */
  const isLeftBehind = (room: RoomListItemView): boolean => {
    let last = confirmedNext(room)
    while (last?.is_tombstoned && last !== room) last = confirmedNext(last)
    return !!last && last !== room
  }
  const leftBehind = remembered((summary: RoomSummary): RoomSummary => ({...summary, leftBehind: true}))

  return {
    by: roomId => {
      const room = joined(roomId)
      const closing = room?.is_tombstoned ? closingOf(room) : null
      return !room || !closing ? null : {...closing, joined: !!joined(closing.next?.address), confirmed: !!confirmedNext(room)}
    },
    before: roomId => rooms().find(room => room.state === 'joined' && confirmedNext(room)?.room_id === roomId)?.room_id ?? null,
    checkIsOpen: roomId => {
      if (isClosed({rooms}, roomId)) throw new Error('This chat goes on in a new room, so nothing was sent.')
    },
    addTo: (room, summary) => (isLeftBehind(room) ? leftBehind(summary) : summary),
  }
}

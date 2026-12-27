import type {RoomListItemView} from '@/engine/generated/protocol'
import {PERSON_ID, ROOM_ID} from './address'
import type {ChatApi, Person, Replacement, RoomSummary} from './api'
import {isClosed, remembered, type ChatCore} from './core'
import {inTime, toPerson} from './people'

const LOOK_UP_MS = 4000
const LONGEST_ID = 255

/** Not an address like `#lake:x.org`: whoever has that could let it lead elsewhere later. And nothing that can't be seen, or
 *  that turns round what stands beside it. */
const roomIn = (id: unknown): string | null => (typeof id === 'string' && id.length <= LONGEST_ID && ROOM_ID.test(id) && !/\p{C}/u.test(id) ? id : null)
const fields = (value: unknown): Record<string, unknown> => Object(value) as Record<string, unknown>

interface Closing {
  next: Replacement['next']
  by: Person
}
const TRIES = 3
const AGAIN_MS = 1000
/** What's in the engine's memory about a room: null if there's nothing, undefined while that isn't known. It's read again once
 *  the engine says anything new of the room. Until that's there, or if it's nothing, the last answer counts. */
const lookedUp = <Answer,>(look: (roomId: string, before: Answer | null | undefined) => Promise<Answer | null>, changed: () => void) => {
  const known = new Map<string, {room: RoomListItemView; answer: Answer | null | undefined}>()
  return (room: RoomListItemView): Answer | null | undefined => {
    const id = room.room_id
    const before = known.get(id)
    if (before?.room === room) return before.answer
    const now = {room, answer: before?.answer}
    known.set(id, now)
    const ask = (triesLeft: number) => {
      if (known.get(id) !== now) return
      const learn = (found: Answer | null) => {
        const answer = found ?? now.answer ?? null
        if (known.get(id) !== now || JSON.stringify(answer) === JSON.stringify(now.answer)) return
        now.answer = answer
        changed()
      }
      look(id, now.answer).then(learn, error => {
        if (triesLeft > 1) return void setTimeout(ask, AGAIN_MS, triesLeft - 1)
        console.warn('Where a closed room goes on couldn’t be read', error)
        learn(null) // so nothing waits for it, and what isn't confirmed is warned of
      })
    }
    ask(TRIES)
    return now.answer
  }
}

/** `changed` is called when the summaries of rooms may be different, too. */
export const createReplaced = ({engine: {rpc}, userId, rooms}: ChatCore, changed: () => void): ChatApi['replaced'] & {
  /** Throws if it's closed. An admin's message would get there, and nobody would read it. */
  checkIsOpen(roomId: string): void
  addTo(room: RoomListItemView, summary: RoomSummary): RoomSummary
} => {
  const closingOf = lookedUp<Closing>(async (roomId, before) => {
    const [closing] = (await rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.tombstone', state_key: ''})).map(fields)
    const by = typeof closing?.sender === 'string' ? closing.sender : ''
    const server = PERSON_ID.exec(by)?.[1]
    if (!server) return null
    const address = roomIn(fields(closing.content).replacement_room)
    const servers = address ? await rpc.rooms.upgradeServers({room_id: roomId}).catch(() => []) : []
    const next = address && address !== roomId ? {address, via: [...new Set([server, ...servers])]} : null
    const member = await inTime(rpc.members.member({room_id: roomId, user_id: by}), null, LOOK_UP_MS)
    return {next, by: !member && before?.by.id === by ? before.by : toPerson(member ?? {user_id: by}, userId)}
  }, changed)
  const beforeOf = lookedUp<string>(async roomId => {
    const created = fields(await rpc.room_state.event({room_id: roomId, event_type: 'm.room.create', state_key: ''}))
    return roomIn(fields(created.predecessor).room_id)
  }, changed)

  const joined = (roomId: string | undefined) => rooms().find(room => room.room_id === roomId && room.state === 'joined' && room.room_kind !== 'space')
  /** Any room can name any other, as the one it replaces or the one that replaces it. Only if both do, it's true. */
  const confirms = (next: RoomListItemView, room: RoomListItemView): boolean | null => {
    const before = beforeOf(next)
    return before === undefined ? null : before === room.room_id
  }
  const nextOf = (room: RoomListItemView) => (room.is_tombstoned ? joined(closingOf(room)?.next?.address) : undefined)
  const confirmedNext = (room: RoomListItemView): RoomListItemView | undefined => {
    const next = nextOf(room)
    return next && confirms(next, room) ? next : undefined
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
      if (!room || !closing) return null
      const next = nextOf(room)
      return {...closing, joined: !!next, confirmed: next ? confirms(next, room) : false}
    },
    before: roomId => rooms().find(room => room.state === 'joined' && confirmedNext(room)?.room_id === roomId)?.room_id ?? null,
    checkIsOpen: roomId => {
      if (isClosed({rooms}, roomId)) throw new Error('This chat is closed, so nothing was sent.')
    },
    addTo: (room, summary) => (isLeftBehind(room) ? leftBehind(summary) : summary),
  }
}

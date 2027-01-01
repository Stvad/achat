import type {RoomListItemView} from '@/engine/generated/protocol'
import {PERSON_ID, ROOM_ID} from './address'
import type {ChatApi, Message, Person, Replacement, RoomSummary} from './api'
import {isClosed, remembered, type ChatCore} from './core'
import {readRaw} from './lastSaid'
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
  /** What was sent after this came too late. Null if it doesn't say. */
  at: number | null
  /** When this person last said something there. The engine's latest message doesn't tell: it can be an edit, or that they joined. */
  lastSaidAt: number
  /** What this person wrote after that has been answered up to here, on any device. */
  settledTo: number
}
const SETTLED = 'dev.achat.closed_room'
/** What was sent too late is told of for this long, or everybody's goodbyes in rooms that were closed long ago would be. */
const TELL_MS = 7 * 24 * 3_600_000
/** How far the clocks of two servers may differ. Saying that somebody was too late who wasn't is worse than saying nothing. */
const CLOCKS_MS = 2 * 60_000
const SAVE_MS = 10_000
const numberIn = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
/** Of the stored messages. */
const NEARBY = 50
/** After a failure, and last once the engine's copy of a room's state is surely too old: it keeps one for 30 seconds, and that can be from before the closing. */
const AGAIN_MS = [1000, 1000, 31_000]
/** After so many failures, nobody waits for an answer any more. */
const PATIENT_FOR = 3
/** What's in the engine's memory about a room: null if there's nothing, undefined while that isn't known. It's read again once
 *  the engine says anything new of the room. Until that's there, or if it's nothing, the last answer counts. */
const lookedUp = <Answer,>(look: (room: RoomListItemView, before: Answer | null | undefined) => Promise<Answer | null>, {changed, onDispose}: Pick<ChatCore, 'onDispose'> & {changed: () => void}) => {
  const known = new Map<string, {room: RoomListItemView; answer: Answer | null | undefined}>()
  onDispose(() => known.clear()) // so that nothing is asked again
  return (room: RoomListItemView): Answer | null | undefined => {
    const id = room.room_id
    const before = known.get(id)
    if (before?.room === room) return before.answer
    const now = {room, answer: before?.answer}
    known.set(id, now)
    const ask = (failures: number) => {
      if (known.get(id) !== now) return
      const learn = (found: Answer | null) => {
        const answer = found ?? now.answer ?? null
        if (known.get(id) !== now || JSON.stringify(answer) === JSON.stringify(now.answer)) return
        now.answer = answer
        changed()
      }
      look(room, now.answer).then(learn, error => {
        if (failures < AGAIN_MS.length) setTimeout(ask, AGAIN_MS[failures], failures + 1)
        if (failures + 1 !== PATIENT_FOR) return
        console.warn('Where a closed room goes on couldn’t be read', error)
        learn(null) // so nothing waits for it, and what isn't confirmed is warned of
      })
    }
    ask(0)
    return now.answer
  }
}

/** `changed` is called when the summaries of rooms may be different, too. */
export const createReplaced = ({engine: {rpc}, userId, rooms, onDispose}: ChatCore, {ownIn, changed}: {
  /** What this person wrote and the server has, of what's loaded in a room. */
  ownIn: (roomId: string) => readonly Message[]
  changed: () => void
}): ChatApi['replaced'] & {
  /** Throws if it's closed. An admin's message would get there, and nobody would read it. */
  checkIsOpen(roomId: string): void
  addTo(room: RoomListItemView, summary: RoomSummary): RoomSummary
} => {
  const closingOf = lookedUp<Closing>(async ({room_id: roomId, latest_event: latest}, before) => {
    const [closing] = (await rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.tombstone', state_key: ''})).map(fields)
    // It can say that a room is closed, and answer from a copy of its state that's from before. Often nothing new comes after that which would have this read again.
    if (!closing) throw new Error('The engine doesn’t have the closing yet')
    const by = typeof closing.sender === 'string' ? closing.sender : ''
    const server = PERSON_ID.exec(by)?.[1]
    if (!server) return null
    const address = roomIn(fields(closing.content).replacement_room)
    const servers = address ? await rpc.rooms.upgradeServers({room_id: roomId}).catch(() => []) : []
    const next = address && address !== roomId ? {address, via: [...new Set([server, ...servers])]} : null
    const member = await inTime(rpc.members.member({room_id: roomId, user_id: by}), null, LOOK_UP_MS)
    const closedAt = numberIn(closing.origin_server_ts)
    const known = {
      next, by: !member && before?.by.id === by ? before.by : toPerson(member ?? {user_id: by}, userId),
      at: closedAt === null ? null : closedAt + (server === PERSON_ID.exec(userId)?.[1] ? 0 : CLOCKS_MS),
    }
    // Most closed rooms have been quiet for long, and there can be hundreds.
    if (latest?.timestamp && latest.timestamp < Date.now() - TELL_MS) return {...known, lastSaidAt: 0, settledTo: before?.settledTo ?? 0}
    const messages = (await rpc.timeline.events({room_id: roomId, event_type: 'm.room.message', limit: NEARBY}).catch(() => [])).map(event => readRaw(event, userId))
    const settled = fields(await rpc.room_state.accountData({room_id: roomId, event_type: SETTLED}).catch(() => null))
    return {
      ...known, lastSaidAt: messages.find(({sender, isSaid}) => isSaid && sender === userId)?.at ?? 0,
      settledTo: numberIn(settled.settled_to) ?? before?.settledTo ?? 0,
    }
  }, {changed, onDispose})
  const beforeOf = lookedUp<string>(async ({room_id: roomId}) => {
    const created = fields(await rpc.room_state.event({room_id: roomId, event_type: 'm.room.create', state_key: ''}))
    return roomIn(fields(created.predecessor).room_id)
  }, {changed, onDispose})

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
  const withTooLate = remembered((summary: RoomSummary): RoomSummary => ({...summary, sentTooLate: true}))
  /** What was settled here, because the server's word of that takes a moment. */
  const settledHere = new Map<string, number>()
  let saving: Promise<unknown> = Promise.resolve()
  const closingNow = (room: RoomListItemView) => (room.is_tombstoned ? closingOf(room) : null)
  const isTooLate = (room: RoomListItemView, sentAt: number): boolean => {
    const {at, settledTo} = closingNow(room) ?? {at: null, settledTo: 0}
    return at !== null && sentAt > Math.max(at, settledTo, settledHere.get(room.room_id) ?? 0, Date.now() - TELL_MS)
  }

  return {
    by: roomId => {
      const room = joined(roomId)
      const closing = room && closingNow(room)
      if (!room || !closing) return null
      const next = nextOf(room)
      return {next: closing.next, by: closing.by, joined: !!next, confirmed: next ? confirms(next, room) : false}
    },
    before: roomId => rooms().find(room => room.state === 'joined' && confirmedNext(room)?.room_id === roomId)?.room_id ?? null,
    checkIsOpen: roomId => {
      if (isClosed({rooms}, roomId)) throw new Error('This chat is closed, so nothing was sent.')
    },
    addTo: (room, summary) => {
      const isLate = isTooLate(room, closingNow(room)?.lastSaidAt ?? 0)
      const known = isLate ? withTooLate(summary) : summary
      return isLeftBehind(room) ? leftBehind(known) : known
    },
    tooLate: roomId => {
      const room = joined(roomId)
      return room?.is_tombstoned ? ownIn(roomId).filter(({sentAt}) => isTooLate(room, sentAt)) : []
    },
    settle: ({roomId, sentAt}) => {
      settledHere.set(roomId, Math.max(sentAt, settledHere.get(roomId) ?? 0))
      changed()
      const save = () => rpc.room_state.setAccountData({room_id: roomId, event_type: SETTLED, content: {settled_to: settledHere.get(roomId)}})
        .catch((error: unknown) => console.warn('Your other devices will tell again of what was sent too late', error))
      // One after the other, so that the last one stays. One that hangs doesn't keep the others.
      saving = saving.then(() => inTime<unknown>(save(), null, SAVE_MS))
    },
  }
}

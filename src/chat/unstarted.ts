import {EngineError} from '@/engine/engine'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {inTime} from './people'
import {isNameless} from './rooms'
import {within} from './until'

export interface StateEvent {type?: unknown; state_key?: unknown; sender?: unknown; event_id?: unknown; origin_server_ts?: unknown; content?: {membership?: unknown; additional_creators?: unknown; users?: unknown; [other: string]: unknown}}
export const membershipIn = (state: readonly StateEvent[], userId: string) => state.find(event => event.type === 'm.room.member' && event.state_key === userId)?.content?.membership ?? 'leave'

/** Who is there or invited, besides this person and those who are `leftOut`. */
export const othersIn = (state: readonly StateEvent[], userId: string, leftOut: ReadonlySet<string> = new Set()): string[] => state.flatMap(({type, state_key: id, content}) =>
  (type === 'm.room.member' && typeof id === 'string' && id !== userId && !leftOut.has(id) && ['join', 'invite'].includes(content?.membership as string) ? [id] : []))

/** What somebody wants to begin. */
export type Wanted = {person: string} | {group: string; encrypted: boolean}

/** One request to make a room, noted before it's sent. */
interface Try {
  wanted: Wanted
  /** Who else should be in it. The server may still be inviting them. */
  people: readonly string[]
  from: number
  /** When it was over, or the same as `from` if achat was closed before that. */
  to: number
  /** When the same was last tried, in whichever room. */
  lastAt: number
  /** The rooms there were already. */
  notIt: readonly string[]
  /** Those that somebody has opened here. There may be a draft in it, or a message that waits, which the engine can forget to say. */
  opened: readonly string[]
  /** What it made. Null if that isn't known, as when it failed. */
  made: string | null
  /** It was tried again and that worked. So it's not for trying again, but its room may still turn up. Never for a chat with
   *  one person: the same again is still that chat. */
  isOver: boolean
}

/** How far the clocks of the server and the device may be apart. If it's more, trying again makes another room, and the first stays. */
const CLOCKS_MS = 60_000
/** Synapse goes on inviting when nobody waits for its answer any more: four times for up to a minute. Somebody who gets
 *  the invitation then must not find a room that nobody is in. */
const LEAVE_AFTER_MS = 10 * 60_000
const FORGET_AFTER_MS = 30 * 24 * 3_600_000
const PATIENCE_MS = 30_000
const UNCLEAR = 'The server didn’t say whether this chat was begun already. Try again in a moment.'
/** If the server didn't say, or a chat is being started. */
const AGAIN_MS = 60_000
/** Later than any clock says. */
const TOMORROW_MS = 24 * 3_600_000
/** What a server puts in a new room. With anything else, somebody has done something with it. */
const FROM_THE_START = new Set(['create', 'member', 'power_levels', 'join_rules', 'history_visibility', 'guest_access', 'encryption', 'name'].map(name => `m.room.${name}`))
/** What the engine puts there as well, so that there can be calls. Only as long as there can. */
const CALL_SLOTS = new Set(['m.rtc.slot', 'org.matrix.msc4143.rtc.slot'])
const isFromTheStart = ({type, content}: StateEvent) => FROM_THE_START.has(type as string) || (CALL_SLOTS.has(type as string) && content?.status === 'open')

/** Then the user, and any id. */
const KEY = 'achat.unstarted '
const keysWith = (start: string) => Object.keys(localStorage).filter(key => key.startsWith(start))
/** For signing out. */
export const forgetUnstarted = async (): Promise<void> => keysWith(KEY).forEach(key => localStorage.removeItem(key))

const isTry = (value: unknown): value is Try => {
  const {wanted, people, from, to, lastAt, notIt, opened} = Object(value) as Partial<Record<keyof Try, unknown>>
  const {person, group} = Object(wanted) as {person?: unknown; group?: unknown}
  return [from, to, lastAt].every(Number.isFinite) && [people, notIt, opened].every(Array.isArray) && (typeof person === 'string' || typeof group === 'string')
}

/** The tries of this person on this device that didn't work, and all for a chat with one person, also from before achat was closed. */
const createNotes = (userId: string) => {
  const mine = `${KEY}${userId} `
  const tries = new Map<string, Try>()
  for (const key of keysWith(mine)) {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key)!)
      if (isTry(saved) && saved.lastAt > Date.now() - FORGET_AFTER_MS) tries.set(key, saved)
      else localStorage.removeItem(key)
    } catch {
      localStorage.removeItem(key)
    }
  }
  const keep = (key: string, now: Try) => {
    try {
      localStorage.setItem(key, JSON.stringify(now))
    } catch (error) {
      console.warn('A chat that may not get started isn’t noted', error)
    }
  }
  const change = (key: string, what: Partial<Try>) => {
    const now = {...tries.get(key)!, ...what}
    tries.set(key, now)
    // Signing out may have taken it away while the server was asked.
    if (localStorage.getItem(key) !== null) keep(key, now)
  }
  return {
    all: () => [...tries.values()],
    add: (one: Try) => {
      const key = mine + crypto.randomUUID()
      tries.set(key, one)
      keep(key, one)
      return {
        change: (what: Partial<Try>) => change(key, what),
        forget: () => {
          tries.delete(key)
          localStorage.removeItem(key)
        },
      }
    },
    changeAll: (which: (one: Try) => boolean, what: (one: Try) => Partial<Try>) => tries.forEach((one, key) => which(one) && change(key, what(one))),
  }
}

const isSame = (a: Wanted, b: Wanted) => ('person' in a ? 'person' in b && a.person === b.person : 'group' in b && a.group === b.group && a.encrypted === b.encrypted)

/** By what's known without asking the server. */
const couldHaveMade = ({made, notIt}: Try, roomId: string) => (made === null ? !notIt.includes(roomId) : made === roomId)
/** The same of a room in the list. */
const mayBeFor = (wanted: Wanted, room: RoomListItemView) => !room.is_direct && ('person' in wanted || room.name === wanted.group)

/** The other person in a direct chat has the same rights as whoever began it. So it says who that is, even if they couldn't be
 *  invited. A group has a name. */
const isBegunFor = (personId: string, userId: string, state: readonly StateEvent[]) => {
  const named = state.flatMap(({type, content}) => (type === 'm.room.create' ? content?.additional_creators ?? [] : type === 'm.room.power_levels' ? Object.keys(Object(content?.users)) : []))
  const others = new Set(named.filter(id => id !== userId))
  return others.size === 1 && others.has(personId) && !state.some(({type}) => type === 'm.room.name')
}

/**
 * A server makes a room first and invites last, so a chat that couldn't be started leaves one behind. Trying again goes on in it.
 * Until then it isn't in the list, and after a while achat leaves it. Both only while the server says that nobody else was ever
 * in it or invited, and that nothing happened there: whatever can't be found out keeps the room.
 *
 * `changed` is called when `isUnstarted` may say something else. `joinedRooms` asks the server.
 */
export const createUnstarted = ({engine: {rpc}, userId, rooms, onDispose}: ChatCore, joinedRooms: () => Promise<readonly string[]>, changed: () => void) => {
  const notes = createNotes(userId)
  let running = 0
  /** What achat has left. The list of rooms may hear of it later. */
  const left = new Set<string>()

  const isFrom = (one: Try, room: RoomListItemView) => room.state === 'joined' && mayBeFor(one.wanted, room) && couldHaveMade(one, room.room_id)
  /** Made by this person for that, and at that time: not long ago, nor in another app since. */
  const isMadeIn = ({wanted, from, to}: Try, state: readonly StateEvent[]) => {
    const isThen = (at: unknown) => typeof at === 'number' && at > from - CLOCKS_MS && at < to + CLOCKS_MS
    return state.some(({type, sender, origin_server_ts: at}) => type === 'm.room.create' && sender === userId && isThen(at))
      && state.some(({type}) => type === 'm.room.encryption') === ('person' in wanted || wanted.encrypted)
      && ('person' in wanted ? isBegunFor(wanted.person, userId, state) : state.some(({type, content}) => type === 'm.room.name' && content?.name === wanted.group))
  }

  /** Nothing was written there. Goes back from the last event to the making of the room: each has to be in its state. */
  const isUnused = async ({room_id, latest_event: latest}: Pick<RoomListItemView, 'room_id' | 'latest_event'>, state: readonly StateEvent[]) => {
    const timeOf = (id: string | null) => Number(state.find(({event_id}) => id !== null && event_id === id)?.origin_server_ts ?? NaN)
    // What waits to be sent has no id yet.
    if (latest && Number.isNaN(timeOf(latest.event_id))) return false
    const madeAt = Number(state.find(({type}) => type === 'm.room.create')?.origin_server_ts)
    let at = Date.now() + TOMORROW_MS
    while (at >= madeAt) {
      const last = timeOf(await rpc.timeline.timestampToEvent({room_id, ts: at, direction: 'backward'}).catch((error: unknown) => {
        if (error instanceof EngineError && !error.isUnreachable) return null // not every server can say
        throw error
      }))
      if (!(last <= at)) return false
      at = last - 1
    }
    return true
  }

  /** Unless somebody is in it or may still get invited who isn't wanted any more, or it has been used since: whoever is invited
   *  can read what's there. If the one person it's for is there or invited already, it's their chat, used or not. */
  const findHalfMade = async (wanted: Wanted, people: readonly string[]) => {
    const tries = notes.all().filter(one => !one.isOver && isSame(one.wanted, wanted) && one.people.every(id => people.includes(id)))
    if (!tries.length) return null
    let unused: {room_id: string; state: readonly StateEvent[]} | null = null
    for (const room_id of await joinedRooms()) {
      const its = tries.filter(one => couldHaveMade(one, room_id))
      const room = rooms().find(one => one.room_id === room_id)
      // The list can have a room before its name.
      const isOther = room && (room.join_rule === 'public' || (!isNameless(room) && !mayBeFor(wanted, room)))
      if (!its.length || left.has(room_id) || isOther) continue
      const state = await rpc.room_state.fullState({room_id}) as StateEvent[]
      const isForThem = state.every(({type, state_key: id, content}) => type !== 'm.room.member' || id === userId || content?.membership === 'leave' || people.includes(id as string))
      const isOpen = !state.some(({type}) => type === 'm.room.tombstone') && people.every(id => ['join', 'invite', 'leave'].includes(membershipIn(state, id) as string))
      if (!isForThem || !isOpen || membershipIn(state, userId) !== 'join' || !its.some(one => isMadeIn(one, state))) continue
      if ('person' in wanted && membershipIn(state, wanted.person) !== 'leave') return {room_id, state}
      if (!unused && await isUnused({room_id, latest_event: room?.latest_event ?? null}, state)) unused = {room_id, state}
    }
    return unused
  }
  /** The same, once the engine knows the room: it does nothing in one that it hasn't heard of. For whoever is in it already, joining changes nothing. */
  const reachHalfMade = async (wanted: Wanted, people: readonly string[]) => {
    const work = async () => {
      const found = await findHalfMade(wanted, people)
      if (found && !rooms().some(({room_id}) => room_id === found.room_id)) await rpc.rooms.join({address: found.room_id, via: []})
      return found
    }
    // Any other failure would be explained as one of inviting them.
    return within(PATIENCE_MS, work(), UNCLEAR).catch((cause: unknown) => { throw cause instanceof EngineError && cause.isUnreachable ? cause : new Error(UNCLEAR, {cause}) })
  }

  /** The tries that could have left this room behind. */
  const triesFor = (room: RoomListItemView) => notes.all().filter(one => ('group' in one.wanted || isNameless(room)) && isFrom(one, room) && !one.opened.includes(room.room_id))
  const isUntouched = async (room: RoomListItemView): Promise<boolean> => {
    const state = await rpc.room_state.fullState({room_id: room.room_id}) as StateEvent[]
    const isAlone = state.every(({type, state_key: id, content}) => type !== 'm.room.member' || (id === userId && content?.membership === 'join'))
    const its = triesFor(room).filter(one => isMadeIn(one, state))
    // With nobody else in it, a group that was meant to be like that is just right.
    if (!isAlone || !state.every(isFromTheStart) || its.some(({people}) => !people.length)) return false
    return its.some(({to}) => state.every(({origin_server_ts: at}) => (at as number) < to + CLOCKS_MS)) && isUnused(room, state)
  }

  /** What was found out last. The engine gives a new `room` whenever it hears anything of it. */
  const looked = new Map<string, {room: RoomListItemView; is: boolean}>()
  /** Rooms in which something has happened, or that were never one. That stays so. */
  const kept = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  onDispose(() => {
    timers.forEach(clearTimeout)
    looked.clear() // so that a look that's still going on does nothing
  })
  const dueIn = (room: RoomListItemView) => (running ? AGAIN_MS : Math.max(...triesFor(room).map(({lastAt}) => lastAt)) + LEAVE_AFTER_MS - Date.now())
  const lookLater = (roomId: string, ms: number) => {
    clearTimeout(timers.get(roomId))
    timers.set(roomId, setTimeout(() => {
      const room = rooms().find(({room_id}) => room_id === roomId)
      if (room && triesFor(room).length) void look(room)
    }, ms))
  }
  /** And leaves it when it's time. */
  const look = async (room: RoomListItemView) => {
    const roomId = room.room_id
    const before = looked.get(roomId)
    const now = {room, is: before?.is ?? false}
    looked.set(roomId, now)
    const found = await inTime<boolean | null>(isUntouched(room), null, PATIENCE_MS)
    if (looked.get(roomId) !== now) return
    // Without an answer, only what was found out about the same still holds.
    now.is = found ?? (before?.room === room && before.is)
    if (now.is !== (before?.is ?? false)) changed()
    // While one is being made, it isn't complete, and it isn't known how long that takes.
    if (found === null || (!found && running)) return lookLater(roomId, AGAIN_MS)
    if (!found) return void kept.add(roomId)
    if (!triesFor(room).length) return
    const ms = dueIn(room)
    if (ms > 0) return lookLater(roomId, ms)
    if (!rooms().includes(room)) return // it's looked at again, because something has happened
    left.add(roomId)
    // Not `rooms.leave`, for the reasons at `createLeave` (./joining.ts).
    await rpc.members.kick({room_id: roomId, user_id: userId}).catch((error: unknown) => {
      console.warn('A chat that wasn’t started couldn’t be left yet', error)
      left.delete(roomId)
      lookLater(roomId, AGAIN_MS)
    })
  }

  return {
    isUnstarted: (room: RoomListItemView): boolean => {
      if (left.has(room.room_id)) return true
      if (kept.has(room.room_id) || !triesFor(room).length) return false
      if (looked.get(room.room_id)?.room !== room) void look(room)
      return looked.get(room.room_id)!.is
    },
    /** From then on it's a room like any other. Called often. */
    opened: (roomId: string) => {
      const room = notes.all().length ? rooms().find(({room_id}) => room_id === roomId) : undefined
      if (!room || !triesFor(room).length) return
      notes.changeAll(one => isFrom(one, room), one => ({opened: [...one.opened, roomId]}))
      changed()
    },
    /** Goes on in the room of a try that failed, or makes one. Also if only the answer got lost, or somebody couldn't be invited. */
    attempt: async (wanted: Wanted, people: readonly string[], {goOn, make}: {
      goOn: (halfMade: {room_id: string; state: readonly StateEvent[]}) => Promise<void>
      make: () => Promise<string>
    }): Promise<string> => {
      const changeSame = (change: (one: Try) => Partial<Try>) => notes.changeAll(one => isSame(one.wanted, wanted), change)
      const goOnOrMake = async () => {
        const halfMade = await reachHalfMade(wanted, people)
        if (halfMade) {
          changeSame(one => (one.people.length ? {people: [...new Set([...one.people, ...people])]} : {}))
          await goOn(halfMade)
          return halfMade.room_id
        }
        const from = Date.now()
        const notIt = rooms().map(({room_id}) => room_id)
        const note = notes.add({wanted, people, from, to: from, lastAt: from, notIt, opened: [], made: null, isOver: false})
        try {
          const roomId = await make()
          // The engine doesn't say if it couldn't list a chat as one with this person. Then only the note leads back to it.
          // And with nobody in it, a group looks like one that wasn't started. The list of rooms may hear of it only later.
          if ('group' in wanted && people.length) note.forget()
          else note.change({to: Date.now(), made: roomId})
          return roomId
        } catch (error) {
          note.change({to: Date.now()})
          throw error
        }
      }
      running++
      changeSame(() => ({lastAt: Date.now()}))
      try {
        const roomId = await goOnOrMake()
        if ('group' in wanted) changeSame(() => ({isOver: true}))
        return roomId
      } finally {
        running--
        changeSame(() => ({lastAt: Date.now()}))
      }
    },
  }
}

export type Unstarted = ReturnType<typeof createUnstarted>

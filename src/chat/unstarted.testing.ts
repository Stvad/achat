import {vi} from 'vitest'
import {joiningIn} from './joining.testing'

export const [ME, BEA, CLEO] = ['@me:x', '@b:nowhere', '@c:x']
export const MINUTE = 60_000
/** This device has no key for it. */
export const UNREADABLE = 'm.room.encrypted'
/** By which there can be calls in a room. The engine makes them with it, one by the newer name and one by the older. */
export const CALL_SLOTS = [['m.rtc.slot', 'm.call#room'], ['org.matrix.msc4143.rtc.slot', 'm.call#ROOM']] as const
type Event = Record<string, unknown> & {type: string; content?: object}
export interface Room {id: string; membership: string; events: Event[]; name: string; isPublic: boolean}

/** As Synapse 1.167 does it (measured): it makes the room, then invites, and keeps the room if that fails. */
export const createServer = () => {
  const rooms: Room[] = []
  let count = 0
  const server = {
    rooms,
    answers: true,
    /** Whether the server of the one who's invited does. */
    theirs: false,
    /** What an invitation waits for. */
    slow: null as Promise<unknown> | null,
    left: [] as string[],
    /** How often it was asked which rooms there are. */
    asked: 0,
    last: () => rooms.at(-1)!,
    add: (room: Room, type: string, content: object = {}, state_key: string | null = '', sender = ME) =>
      void room.events.push({type, state_key, sender, content, event_id: `$${++count}`, origin_server_ts: Date.now()}),
    member: (room: Room, id: string, membership: string) => server.add(room, 'm.room.member', {membership}, id),
    make: ({person, name = 'Empty Room', sender = ME, encrypted = true, isPublic = false}: {person?: string; name?: string; sender?: string; encrypted?: boolean; isPublic?: boolean} = {}) => {
      const room: Room = {id: `!${++count}:x`, membership: 'joined', events: [], name, isPublic}
      server.add(room, 'm.room.create', person ? {additional_creators: [person]} : {}, '', sender)
      server.member(room, ME, 'join')
      ;['m.room.power_levels', 'm.room.join_rules', 'm.room.history_visibility', 'm.room.guest_access', ...(encrypted ? ['m.room.encryption'] : [])].forEach(type => server.add(room, type))
      for (const [type, slot] of CALL_SLOTS) server.add(room, type, {status: 'open', application: {type: 'm.call'}}, slot)
      if (!person) server.add(room, 'm.room.name', {name})
      rooms.push(room)
      return room
    },
    invite: async (room: Room, id: string) => {
      await server.slow
      if (!server.theirs && id === BEA) throw new Error('their server doesn’t answer')
      server.member(room, id, 'invite')
    },
  }
  const of = (id: string) => {
    if (!server.answers) throw new Error('no connection')
    return rooms.find(room => room.id === id)!
  }
  const rpc = {
    account: {data: async () => null, setDirect: async () => null, inviteTriage: async () => []},
    rooms: {
      createDm: vi.fn(async ({user_id}: {user_id: string}) => {
        const room = server.make({person: user_id})
        await server.invite(room, user_id)
        return room.id
      }),
      create: vi.fn(async ({name, invite}: {name: string; invite: string[]}) => {
        const room = server.make({name})
        for (const id of invite) await server.invite(room, id)
        return room.id
      }),
      invite: async ({room_id, user_id}: {room_id: string; user_id: string}) => server.invite(of(room_id), user_id),
      join: vi.fn(async ({address}: {address: string}) => of(address).id),
    },
    room_state: {
      fullState: vi.fn(async ({room_id}: {room_id: string}) => {
        const now = new Map(of(room_id).events.filter(({state_key}) => state_key !== null).map(event => [`${event.type} ${String(event.state_key)}`, event]))
        return [...now.values()]
      }),
      sendEvent: async ({room_id, state_key}: {room_id: string; state_key: string}) => server.invite(of(room_id), state_key),
    },
    timeline: {timestampToEvent: vi.fn(async ({room_id, ts}: {room_id: string; ts: number}): Promise<unknown> => of(room_id).events.findLast(({origin_server_ts: at}) => (at as number) <= ts)?.event_id ?? null)},
    members: {kick: vi.fn(async ({room_id}: {room_id: string}) => {
      const room = of(room_id)
      server.member(room, ME, 'leave')
      room.membership = 'left'
      server.left.push(room_id)
    })},
  }
  return {server, rpc}
}

let stops: (() => void)[] = []
/** achat, from when it's opened. `rooms` is its list, once the server has said what it was asked. Rooms that aren't
 *  `heard` of aren't in it yet. `waiting` has the messages that weren't sent yet, by room.
 *  The engine has said which rooms there are once `listed` resolves. */
export const open = ({server, server: {rooms}, rpc}: ReturnType<typeof createServer>, heard: (room: Room) => boolean = () => true, waiting = new Map<string, object>(), listed: Promise<unknown> = Promise.resolve()) => {
  const views = new Map<string, object>()
  const view = ({id, membership, name, events, isPublic}: Room) => {
    const now = {room_id: id, state: membership, name, is_direct: false, direct_targets: [], join_rule: isPublic ? 'public' : 'invite', latest_event: waiting.get(id) ?? {event_id: (events.findLast(({type, state_key}) => state_key === null && type !== UNREADABLE) ?? events[1]).event_id}, count: events.length}
    // The engine makes a new one when anything has changed. Its latest
    // event is the last message that can be read, or else that this person joined (seen with Synapse).
    if (JSON.stringify(views.get(id)) !== JSON.stringify(now)) views.set(id, now)
    return views.get(id)!
  }
  const all = () => rooms.filter(heard).map(view)
  type View = Parameters<typeof isUnstarted>[0]
  /** Drawn again only when it's told to, or the engine says something new. */
  let drawn: {of: readonly object[]; rooms: string[]} | null = null
  const {isUnstarted, ...joining} = joiningIn({engine: {rpc}, userId: ME, rooms: all, listed, onDispose: (act: () => void) => stops.push(act)}, () => { drawn = null }, {joinedRooms: async () => {
    server.asked++
    if (!server.answers) throw new Error('no connection')
    return rooms.filter(({membership}) => membership === 'joined').map(({id}) => id)
  }})
  return {
    ...joining,
    rooms: async () => {
      const look = () => {
        const of = all()
        if (!drawn || of.length !== drawn.of.length || of.some((room, i) => room !== drawn!.of[i])) {
          drawn = {of, rooms: []} // while it's drawn, it can be told to again
          const rooms = (of as View[]).filter(room => room.state === 'joined' && !isUnstarted(room)).map(({room_id}) => room_id)
          drawn = {of, rooms}
        }
        return drawn.rooms
      }
      look()
      await vi.advanceTimersByTimeAsync(1)
      return look()
    },
  }
}
export const close = () => {
  stops.forEach(stop => stop())
  stops = []
}
export const wait = (minutes: number) => vi.advanceTimersByTimeAsync(minutes * MINUTE)

import {EngineError} from '@/engine/engine'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {addressIn, messageLink} from './address'
import type {ChatApi} from './api'
import {eventIdOf, type ChatCore} from './core'
import {toPerson} from './people'
import {personIn} from './rooms'

type Rpc = ChatCore['engine']['rpc']
interface StateEvent {type?: unknown; state_key?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: {membership?: unknown; additional_creators?: unknown; users?: unknown}}
const membershipIn = (state: readonly StateEvent[], userId: string) => state.find(event => event.type === 'm.room.member' && event.state_key === userId)?.content?.membership ?? 'leave'

/** Asked of the server, because the engine's memory may be from before they left. Where it's `GONE`, nobody would read what's
 *  written there to this person. */
const membershipOf = async (rpc: Rpc, member: {room_id: string; user_id: string}): Promise<unknown> => {
  const state = await rpc.room_state.fullState({room_id: member.room_id}).catch(() => null) as StateEvent[] | null
  return state ? membershipIn(state, member.user_id) : (await rpc.members.member(member).catch(() => null))?.membership
}
const GONE = 'leave'

/** How far the clocks of the server and the device may be apart. If it's more, trying again makes another room. */
const CLOCKS_MS = 60_000

/** A room can be there although making it failed: if only the answer got lost, or somebody couldn't be invited, which the
 *  server does last. Then trying again goes on with that one, unless there's somebody in it who isn't wanted any more. */
const createRetries = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']) => {
  /** The tries that failed, until `worked`: from start to end, and the rooms there were before. */
  const failed: {from: number; to: number; before: ReadonlySet<string>}[] = []
  /** Rather than one from long ago, or one that was made in another app since. */
  const isFromThen = (at: unknown) => typeof at === 'number' && failed.some(({from, to}) => at > from - CLOCKS_MS && at < to + CLOCKS_MS)
  const isNew = (roomId: string) => failed.some(({before}) => !before.has(roomId))
  return {
    findHalfMade: async ({people, encrypted, mayBe, isIt = () => true}: {
      people: readonly string[]
      encrypted: boolean
      /** By what's known of a room without asking the server. */
      mayBe: (room: RoomListItemView) => boolean
      isIt?: (state: readonly StateEvent[]) => boolean
    }) => {
      for (const {room_id} of rooms().filter(room => isNew(room.room_id) && room.state === 'joined' && mayBe(room))) {
        const state = await rpc.room_state.fullState({room_id}) as StateEvent[]
        const isMine = state.some(({type, sender, origin_server_ts: at}) => type === 'm.room.create' && sender === userId && isFromThen(at))
        const isForThem = state.every(({type, state_key: id, content}) => type !== 'm.room.member' || id === userId || content?.membership === 'leave' || people.includes(id as string))
        if (isMine && isForThem && state.some(({type}) => type === 'm.room.encryption') === encrypted && isIt(state)) return {room_id, state}
      }
      return null
    },
    make: (request: () => Promise<string>) => {
      const from = Date.now()
      const before = new Set(rooms().map(({room_id}) => room_id))
      return request().catch((error: unknown) => {
        failed.push({from, to: Date.now(), before})
        throw error
      })
    },
    worked: () => { failed.length = 0 },
  }
}

const createGroups = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']): ChatApi['joining']['group'] => {
  const {findHalfMade, make, worked} = createRetries(rpc, userId, rooms)
  return async ({name, people, encrypted}) => {
    const halfMade = await findHalfMade({people, encrypted, mayBe: room => room.name === name && !room.is_direct})
    if (halfMade) for (const user_id of people) if (membershipIn(halfMade.state, user_id) === 'leave') await rpc.rooms.invite({room_id: halfMade.room_id, user_id})
    const roomId = halfMade?.room_id ?? await make(() => rpc.rooms.create({name, invite: [...people], encrypted, kind: 'text', public: false, federate: true}))
    worked()
    return roomId
  }
}

/** Asked again while it's still finding out, the engine would make a second chat with someone. */
const once = (find: (personId: string) => Promise<string>) => {
  const finding = new Map<string, Promise<string>>()
  return (personId: string) => {
    const now = finding.get(personId) ?? find(personId).finally(() => finding.delete(personId))
    finding.set(personId, now)
    return now
  }
}

/** The other person has the same rights in a direct chat as whoever began it. So it says who that is, even if they couldn't be
 *  invited. A group has a name. */
const isBegunFor = (personId: string, userId: string) => (state: readonly StateEvent[]) => {
  const named = state.flatMap(({type, content}) => (type === 'm.room.create' ? content?.additional_creators ?? [] : type === 'm.room.power_levels' ? Object.keys(Object(content?.users)) : []))
  const others = new Set(named.filter(id => id !== userId))
  return others.size === 1 && others.has(personId) && !state.some(({type}) => type === 'm.room.name')
}

const createDirect = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']): ChatApi['joining']['direct'] => {
  const retries = new Map<string, ReturnType<typeof createRetries>>()
  /** The engine's own `invite` doesn't say that it's a direct chat, so to them it would be a group. */
  const inviteToDirect = (roomId: string, personId: string) =>
    rpc.room_state.sendEvent({room_id: roomId, event_type: 'm.room.member', state_key: personId, content: {membership: 'invite', is_direct: true}})
  /** The engine's list says that an invitation is to a direct chat, and only with whom if this person was in it before. Then it
   *  may not say that it's direct, because the engine's own `invite` didn't. */
  const invitationFrom = async (personId: string) => {
    const toDirect = rooms().filter(room => room.state === 'invited' && room.room_kind !== 'space' && (room.is_direct || room.direct_targets.includes(personId)))
    if (!toDirect.length) return null
    const theirs = (await rpc.account.inviteTriage()).filter(({inviter}) => inviter === personId)
    return toDirect.find(({room_id}) => theirs.some(invitation => invitation.room_id === room_id))?.room_id ?? null
  }
  /** The chats of two that `isOne` picks, the one with the newest message first. */
  const look = async (personId: string, isOne: (room: RoomListItemView) => boolean) => {
    const chats = await Promise.all(rooms().filter(room => room.state === 'joined' && !room.is_tombstoned && isOne(room))
      .sort((a, b) => (b.latest_event?.timestamp ?? 0) - (a.latest_event?.timestamp ?? 0))
      .map(async ({room_id}) => ({room_id, membership: await membershipOf(rpc, {room_id, user_id: personId})})))
    const there = chats.find(({membership}) => membership === 'join') ?? chats.find(({membership}) => membership !== GONE)
    return {there: there?.room_id ?? null, left: chats.map(({room_id}) => room_id)}
  }
  /** For some seconds after joining, the engine's list doesn't say yet that a chat is direct. The server knows. */
  const lookOnServer = async (personId: string) => {
    const direct = Object(await rpc.account.data({event_type: 'm.direct'}).catch(() => null)) as Record<string, unknown>
    const isWith = (id: string, roomId: string) => Array.isArray(direct[id]) && direct[id].includes(roomId)
    return look(personId, room => Object.keys(direct).filter(id => isWith(id, room.room_id)).join() === personId)
  }
  return once(async personId => {
    // `createDm` would take the one that the engine heard of first, whoever is still in it.
    const {there, left} = await look(personId, room => personIn(room) === personId)
    const chat = there ?? (await lookOnServer(personId)).there ?? await invitationFrom(personId)
    if (chat !== null) return chat
    if (left.length) {
      await rpc.rooms.invite({room_id: left[0], user_id: personId})
      return left[0]
    }
    if (!retries.has(personId)) retries.set(personId, createRetries(rpc, userId, rooms))
    const {findHalfMade, make} = retries.get(personId)!
    const halfMade = await findHalfMade({people: [personId], encrypted: true, mayBe: room => !room.is_direct, isIt: isBegunFor(personId, userId)})
    const roomId = halfMade?.room_id ?? await make(() => rpc.rooms.createDm({user_id: personId, encrypt_new: true}))
    // It can still find an old chat that they've left, if achat hasn't heard of that one yet.
    if (await membershipOf(rpc, {room_id: roomId, user_id: personId}) === GONE) await (halfMade ? inviteToDirect(roomId, personId) : rpc.rooms.invite({room_id: roomId, user_id: personId}))
    // From now on `createDm` finds this one too. The engine refuses it for somebody who isn't invited.
    if (halfMade) await rpc.account.setDirect({room_id: roomId, direct: true, user_id: personId})
    return roomId
  })
}

export const createJoining = ({engine: {rpc}, userId, rooms}: ChatCore): ChatApi['joining'] => ({
  addressIn,
  // This account is in the room, so its server knows it.
  linkTo: message => messageLink(message.roomId, eventIdOf(message), userId.slice(userId.indexOf(':') + 1)),
  direct: createDirect(rpc, userId, rooms),
  group: createGroups(rpc, userId, rooms),
  invitation: async roomId => {
    const invitation = (await rpc.account.inviteTriage()).find(({room_id}) => room_id === roomId)
    const from = invitation?.inviter
    const member = from ? await rpc.members.member({room_id: roomId, user_id: from}).catch(() => null) : null
    return {
      from: from ? toPerson(member ?? {user_id: from}, userId) : null,
      known: !!invitation?.shares_room,
      reason: invitation?.reason ?? '',
    }
  },
  look: async ({address, via}) => {
    const room = await rpc.rooms.preview({address, via})
    return {
      id: room.room_id, name: room.name ?? room.canonical_alias ?? address, topic: room.topic_preview ?? '', picture: room.avatar_url,
      people: room.num_joined_members, encrypted: room.encrypted, space: room.room_kind === 'space',
      access: room.state === 'joined' ? 'joined' : room.join_rule === 'public' || room.state === 'invited' ? 'open' : 'maybe',
    }
  },
  join: ({address, via}) => rpc.rooms.join({address, via}).catch((error: unknown) => {
    throw error instanceof EngineError && error.errcode === 'M_FORBIDDEN' ? new Error('That room doesn’t let you in. You may need an invitation.', {cause: error}) : error
  }),
  leave: async roomId => {
    // Not `rooms.leave`: that also leaves every room this one claims to replace, and whoever made it
    // can claim any. Removing yourself takes no rights, and works for an invitation too.
    await rpc.members.kick({room_id: roomId, user_id: userId})
  },
})

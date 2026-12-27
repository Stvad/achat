import type {RoomListItemView} from '@/engine/generated/protocol'
import {addressIn} from './address'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toPerson} from './people'
import {personIn} from './rooms'

type Rpc = ChatCore['engine']['rpc']
interface StateEvent {type?: unknown; state_key?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: {membership?: unknown; additional_creators?: unknown; users?: unknown}}
const memberIn = (state: readonly StateEvent[], userId: string) => state.find(event => event.type === 'm.room.member' && event.state_key === userId)

/** Whether nobody would read what's written there to this person. Asked of the server, because the engine's memory may be
 *  from before they left. */
const isGone = async (rpc: Rpc, member: {room_id: string; user_id: string}): Promise<boolean> => {
  const state = await rpc.room_state.fullState({room_id: member.room_id}).catch(() => null) as StateEvent[] | null
  const membership = state ? memberIn(state, member.user_id)?.content?.membership ?? 'leave' : (await rpc.members.member(member).catch(() => null))?.membership
  return membership === 'leave'
}

/** How far the clocks of the server and the device may be apart. If it's more, trying again makes another room. */
const CLOCKS_MS = 60_000

/** A room can be there although making it failed: if only the answer got lost, or somebody couldn't be invited, which the
 *  server does last. Then trying again goes on with that one, unless there's somebody in it who isn't wanted any more. */
const createRetries = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']) => {
  /** When it failed since it last worked: from the start to the end of each try, and the rooms there were before. */
  const failed: {from: number; to: number; before: ReadonlySet<string>}[] = []
  /** Rather than one from long ago, or one that was made in another app since. */
  const isFromThen = (at: unknown) => typeof at === 'number' && failed.some(({from, to}) => at > from - CLOCKS_MS && at < to + CLOCKS_MS)
  return {
    findHalfMade: async ({people, encrypted, mayBe, isIt = () => true}: {
      people: readonly string[]
      encrypted: boolean
      /** By what's known of a room without asking the server. */
      mayBe: (room: RoomListItemView) => boolean
      isIt?: (state: readonly StateEvent[]) => boolean
    }) => {
      for (const {room_id} of rooms().filter(room => failed.some(({before}) => !before.has(room.room_id)) && room.state === 'joined' && mayBe(room))) {
        const state = await rpc.room_state.fullState({room_id}) as StateEvent[]
        const isMine = state.some(({type, sender, origin_server_ts: at}) => type === 'm.room.create' && sender === userId && isFromThen(at))
        const isForThem = state.every(({type, state_key: id, content}) => type !== 'm.room.member' || id === userId || content?.membership === 'leave' || people.includes(id as string))
        if (isMine && isForThem && state.some(({type}) => type === 'm.room.encryption') === encrypted && isIt(state)) return {room_id, state}
      }
      return null
    },
    make: async (make: () => Promise<string>): Promise<string> => {
      const [from, before] = [Date.now(), new Set(rooms().map(({room_id}) => room_id))]
      return make().catch((error: unknown) => {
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
    const halfMade = await findHalfMade({people, encrypted, mayBe: room => room.name === name})
    if (halfMade) for (const user_id of people) if (!memberIn(halfMade.state, user_id)) await rpc.rooms.invite({room_id: halfMade.room_id, user_id})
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
const isBegunFor = (personId: string) => (state: readonly StateEvent[]) => !state.some(({type}) => type === 'm.room.name') && state.some(({type, content}) =>
  (type === 'm.room.create' && Array.isArray(content?.additional_creators) && content.additional_creators.includes(personId))
  || (type === 'm.room.power_levels' && Object.hasOwn(Object(content?.users), personId)))

const createDirect = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']): ChatApi['joining']['direct'] => {
  const {findHalfMade, make} = createRetries(rpc, userId, rooms)
  return once(async personId => {
    const invitation = rooms().find(room => room.state === 'invited' && personIn(room) === personId)
    if (invitation) return invitation.room_id
    const halfMade = await findHalfMade({people: [personId], encrypted: true, mayBe: room => !room.is_direct, isIt: isBegunFor(personId)})
    const roomId = halfMade?.room_id ?? await make(() => rpc.rooms.createDm({user_id: personId, encrypt_new: true}))
    // It finds the old chat even when the other person has left it, where nobody would read what's written.
    if (await isGone(rpc, {room_id: roomId, user_id: personId})) await rpc.rooms.invite({room_id: roomId, user_id: personId})
    // From now on `createDm` finds this one too. The engine refuses it for somebody who isn't invited.
    if (halfMade) await rpc.account.setDirect({room_id: roomId, direct: true, user_id: personId})
    return roomId
  })
}

export const createJoining = ({engine: {rpc}, userId, rooms}: ChatCore): ChatApi['joining'] => ({
  addressIn,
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
  join: ({address, via}) => rpc.rooms.join({address, via}),
  leave: async roomId => {
    // Not `rooms.leave`: that also leaves every room this one claims to replace, and whoever made it
    // can claim any. Removing yourself takes no rights, and works for an invitation too.
    await rpc.members.kick({room_id: roomId, user_id: userId})
  },
})

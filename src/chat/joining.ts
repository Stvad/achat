import {addressIn} from './address'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toPerson} from './people'
import {personIn} from './rooms'

type Rpc = ChatCore['engine']['rpc']
interface StateEvent {type?: unknown; state_key?: unknown; sender?: unknown; content?: {membership?: unknown}}
const memberIn = (state: readonly StateEvent[], userId: string) => state.find(event => event.type === 'm.room.member' && event.state_key === userId)

/** Whether nobody would read what's written there to this person. Asked of the server, because the engine's memory may be
 *  from before they left. */
const isGone = async (rpc: Rpc, member: {room_id: string; user_id: string}): Promise<boolean> => {
  const state = await rpc.room_state.fullState({room_id: member.room_id}).catch(() => null) as StateEvent[] | null
  const membership = state ? memberIn(state, member.user_id)?.content?.membership ?? 'leave' : (await rpc.members.member(member).catch(() => null))?.membership
  return membership === 'leave'
}

/** A group can be there although making it failed: if only the answer got lost, or somebody couldn't be invited, which the
 *  server does last. Then trying again goes on with that one, unless there's somebody in it who isn't wanted any more. */
const createGroups = (rpc: Rpc, userId: string, rooms: ChatCore['rooms']): ChatApi['joining']['group'] => {
  /** The rooms there were before making a group failed. */
  let hadBefore: ReadonlySet<string> | null = null
  const findHalfMade = async (name: string, people: readonly string[], encrypted: boolean) => {
    for (const {room_id} of rooms().filter(room => hadBefore && !hadBefore.has(room.room_id) && room.state === 'joined' && room.name === name)) {
      const state = await rpc.room_state.fullState({room_id}) as StateEvent[]
      const isMine = state.some(({type, sender}) => type === 'm.room.create' && sender === userId)
      const isForThem = state.every(({type, state_key: id, content}) => type !== 'm.room.member' || id === userId || content?.membership === 'leave' || people.includes(id as string))
      if (isMine && isForThem && state.some(({type}) => type === 'm.room.encryption') === encrypted) return {room_id, state}
    }
    return null
  }
  return async ({name, people, encrypted}) => {
    const halfMade = await findHalfMade(name, people, encrypted)
    hadBefore ??= new Set(rooms().map(({room_id}) => room_id))
    if (halfMade) for (const user_id of people) if (!memberIn(halfMade.state, user_id)) await rpc.rooms.invite({room_id: halfMade.room_id, user_id})
    const roomId = halfMade?.room_id ?? await rpc.rooms.create({name, invite: [...people], encrypted, kind: 'text', public: false, federate: true})
    hadBefore = null
    return roomId
  }
}

export const createJoining = ({engine: {rpc}, userId, rooms}: ChatCore): ChatApi['joining'] => ({
  addressIn,
  direct: async personId => {
    const invitation = rooms().find(room => room.state === 'invited' && personIn(room) === personId)
    if (invitation) return invitation.room_id
    const roomId = await rpc.rooms.createDm({user_id: personId, encrypt_new: true})
    // It finds the old chat even when the other person has left it, where nobody would read what's written.
    if (await isGone(rpc, {room_id: roomId, user_id: personId})) await rpc.rooms.invite({room_id: roomId, user_id: personId})
    return roomId
  },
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

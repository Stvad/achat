import {addressIn} from './address'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toPerson} from './people'
import {personIn} from './rooms'

interface StateEvent {type?: unknown; state_key?: unknown; content?: {membership?: unknown}}

/** Asked of the server, because the engine's memory may be from before the person left. */
const membershipOf = async (rpc: ChatCore['engine']['rpc'], member: {room_id: string; user_id: string}): Promise<unknown> => {
  const state = await rpc.room_state.fullState({room_id: member.room_id}).catch(() => []) as StateEvent[]
  const said = state.find(event => event.type === 'm.room.member' && event.state_key === member.user_id)
  return said ? said.content?.membership : (await rpc.members.member(member).catch(() => null))?.membership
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

export const createJoining = ({engine: {rpc}, userId, rooms}: ChatCore): ChatApi['joining'] => ({
  addressIn,
  direct: once(async personId => {
    const invitation = rooms().find(room => room.state === 'invited' && personIn(room) === personId)
    if (invitation) return invitation.room_id
    const roomId = await rpc.rooms.createDm({user_id: personId, encrypt_new: true})
    // It finds the old chat even when the other person has left it, where nobody would read what's written.
    if (await membershipOf(rpc, {room_id: roomId, user_id: personId}) === 'leave') await rpc.rooms.invite({room_id: roomId, user_id: personId})
    return roomId
  }),
  group: ({name, people, encrypted}) =>
    rpc.rooms.create({name, invite: [...people], encrypted, kind: 'text', public: false, federate: true}),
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

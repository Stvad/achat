import {addressIn} from './address'
import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toPerson} from './people'

export const createJoining = ({engine: {rpc}, userId}: ChatCore): ChatApi['joining'] => ({
  addressIn,
  direct: personId => rpc.rooms.createDm({user_id: personId, encrypt_new: true}),
  group: ({name, people, encrypted}) =>
    rpc.rooms.create({name, invite: [...people], encrypted, kind: 'text', public: false, federate: true}),
  invitation: async roomId => {
    const [invitations, room] = await Promise.all([rpc.account.inviteTriage(), rpc.rooms.listItem({room_id: roomId})])
    const invitation = invitations.find(({room_id}) => room_id === roomId)
    const from = invitation?.inviter
    const member = from ? await rpc.members.member({room_id: roomId, user_id: from}).catch(() => null) : null
    return {
      from: from ? toPerson(member ?? {user_id: from}, userId) : null,
      known: !!invitation?.shares_room,
      reason: invitation?.reason ?? '',
      topic: room.topic_preview ?? '',
    }
  },
  look: async ({address, via}) => {
    const room = await rpc.rooms.preview({address, via})
    return {
      id: room.room_id, name: room.name ?? room.canonical_alias ?? address, topic: room.topic_preview ?? '', picture: room.avatar_url,
      people: room.num_joined_members, encrypted: room.encrypted,
      access: room.state === 'joined' ? 'joined' : room.join_rule === 'public' || room.state === 'invited' ? 'open' : 'maybe',
    }
  },
  join: ({address, via}) => rpc.rooms.join({address, via}),
  leave: async roomId => {
    await rpc.rooms.leave({room_id: roomId})
  },
})

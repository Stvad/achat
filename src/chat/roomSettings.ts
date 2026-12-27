import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toSquarePicture} from './shrink'
import {toOutgoing} from '../../shared/markdown'

export const createRoomSettings = ({engine, userId}: ChatCore): ChatApi['roomSettings'] => {
  const {rpc} = engine
  return {
    allowed: async roomId => {
      const permissions = await rpc.members.permissions({room_id: roomId})
      return {
        invite: permissions.can_invite,
        change: permissions.can_change_settings,
        remove: person => permissions.can_kick && !person.me && person.level < permissions.own_power_level,
      }
    },
    mentionsEveryone: text => text.body.includes('@room') && toOutgoing(text).mentions_room,
    mayMentionEveryone: async (roomId, personId = userId) => {
      const [member, {notifications_room: needed, users_default: usual}] = await Promise.all([rpc.members.member({room_id: roomId, user_id: personId}), rpc.members.powerLevels({room_id: roomId})])
      return (member?.power_level ?? usual) >= needed
    },
    newcomersReadHistory: async roomId => ['shared', 'world_readable'].includes(await rpc.room_state.historyVisibility({room_id: roomId})),
    rename: async (roomId, name) => {
      await rpc.room_state.setName({room_id: roomId, name: name || null})
    },
    setTopic: async (roomId, topic) => {
      await rpc.room_state.setTopic({room_id: roomId, topic})
    },
    setPicture: async (roomId, picture) => {
      await rpc.room_state.setAvatar({room_id: roomId, url: picture && (await engine.upload(await toSquarePicture(picture)))})
    },
  }
}

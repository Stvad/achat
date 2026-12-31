import type {ChatApi, Power, Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {changeLevels, levelFor, POWER_LEVELS} from './levels'
import {LEVEL} from './people'
import {toSquarePicture} from './shrink'
import {toOutgoing} from '../../shared/markdown'

/** Whoever made a room of a newer kind may do everything there, for good. The engine says so with a level that's higher than any real one. */
const isForGood = ({level}: RoomPerson) => level > Number.MAX_SAFE_INTEGER

export const createRoomSettings = ({engine, userId, rooms}: ChatCore): ChatApi['roomSettings'] => {
  const {rpc} = engine
  return {
    allowed: async roomId => {
      const [permissions, levels] = await Promise.all([rpc.members.permissions({room_id: roomId}), rpc.members.powerLevels({room_id: roomId})])
      const own = permissions.own_power_level
      const isBelow = (person: RoomPerson) => !person.me && person.level < own
      return {
        invite: permissions.can_invite,
        change: own >= levelFor('m.room.name', levels),
        remove: person => permissions.can_kick && isBelow(person) && !person.banned,
        ban: person => permissions.can_ban && isBelow(person) && !person.banned,
        unban: person => person.banned && permissions.can_ban && permissions.can_kick && isBelow(person),
        roles: person => {
          if (!permissions.can_change_power_levels || person.banned || isForGood(person) || !(person.me || isBelow(person))) return []
          return (Object.keys(LEVEL) as Role[]).filter(role => (person.role ? role !== person.role : LEVEL[role] !== person.level) && (person.me ? LEVEL[role] < own : LEVEL[role] <= own))
        },
        canTakeBack: (role, by) => LEVEL[role] < (by?.level ?? own),
      }
    },
    powers: async roomId => {
      const levels = await rpc.members.powerLevels({room_id: roomId})
      const needed: Record<Power, number> = {
        remove: levels.kick, ban: levels.ban, delete: levels.redact, change: Math.max(levelFor('m.room.name', levels), levelFor('m.room.avatar', levels)), roles: levelFor(POWER_LEVELS, levels),
      }
      return who => (Object.keys(needed) as Power[]).filter(power => (typeof who === 'string' ? LEVEL[who] : who.level) >= needed[power])
    },
    setRole: (roomId, {id: personId, name, level}, role) => changeLevels(engine, roomId, `the role of ${name} was changed`, ({users, users_default: usual}) => {
      // Old rooms may have numbers as text.
      if (Number(users[personId] ?? usual ?? 0) !== level) throw new Error(`The role of ${name} has changed meanwhile. Look at it again.`)
      return {users: {...users, [personId]: LEVEL[role]}}
    }, async () => (await rpc.members.member({room_id: roomId, user_id: personId}))?.power_level === LEVEL[role]),
    mentionsEveryone: text => text.body.includes('@room') && toOutgoing(text).mentions_room,
    mayMentionEveryone: async (roomId, personId = userId) => {
      const [member, {notifications_room: needed, users_default: usual}] = await Promise.all([rpc.members.member({room_id: roomId, user_id: personId}), rpc.members.powerLevels({room_id: roomId})])
      return (member?.power_level ?? usual) >= needed
    },
    isOpenToAll: roomId => {
      const rule = rooms().find(({room_id}) => room_id === roomId)?.join_rule
      return rule && rule !== 'unknown' ? !['invite', 'private', 'knock'].includes(rule) : null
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

import type {ChatApi, Power, Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {LEVEL} from './people'
import {toSquarePicture} from './shrink'
import {until} from './until'

const KNOWN_WITHIN_MS = 10_000

/** Whoever made a room of a newer kind may do everything there, for good. The engine says so with a level that's higher than any real one. */
const isForGood = ({level}: RoomPerson) => level > Number.MAX_SAFE_INTEGER

export const createRoomSettings = ({engine}: ChatCore): ChatApi['roomSettings'] => {
  const {rpc} = engine
  /** The last change of a role in each room. The engine sends everyone's role each time, from what it has, so the next one has to wait until that's back. */
  const lastRole = new Map<string, Promise<void>>()
  return {
    allowed: async roomId => {
      const permissions = await rpc.members.permissions({room_id: roomId})
      const own = permissions.own_power_level
      const isBelow = (person: RoomPerson) => !person.me && person.level < own
      return {
        invite: permissions.can_invite,
        change: permissions.can_change_settings,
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
      const toSend = (type: string) => levels.events[type] ?? levels.state_default
      const needed: Record<Power, number> = {
        remove: levels.kick, ban: levels.ban, delete: levels.redact, change: Math.max(toSend('m.room.name'), toSend('m.room.avatar')), roles: toSend('m.room.power_levels'),
      }
      return who => (Object.keys(needed) as Power[]).filter(power => (typeof who === 'string' ? LEVEL[who] : who.level) >= needed[power])
    },
    setRole: async (roomId, personId, role) => {
      const change = (lastRole.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
        await rpc.members.setUserPowerLevel({room_id: roomId, user_id: personId, power_level: LEVEL[role]})
        await until(() => rpc.members.member({room_id: roomId, user_id: personId}).then(member => member?.power_level === LEVEL[role], () => false), KNOWN_WITHIN_MS)
      })
      lastRole.set(roomId, change)
      await change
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

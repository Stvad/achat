import type {ChatApi, Power, Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {LEVEL} from './people'
import {toSquarePicture} from './shrink'
import {until, within} from './until'
import {toOutgoing} from '../../shared/markdown'

const KNOWN_WITHIN_MS = 10_000
/** The next change in the same room waits for the answer, so there has to be an end to that. */
const ANSWERED_WITHIN_MS = 30_000

/** Whoever made a room of a newer kind may do everything there, for good. The engine says so with a level that's higher than any real one. */
const isForGood = ({level}: RoomPerson) => level > Number.MAX_SAFE_INTEGER

const POWER_LEVELS = 'm.room.power_levels'
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
interface Levels extends Record<string, unknown> {
  users: Record<string, unknown>
  users_default?: unknown
}

export const createRoomSettings = ({engine, userId, rooms}: ChatCore): ChatApi['roomSettings'] => {
  const {rpc} = engine
  /** The last change of a role in each room. */
  const lastRole = new Map<string, Promise<void>>()
  /** From the server. A change of one role sends everybody's along, so an old copy would undo what others changed since. */
  const levelsIn = async (roomId: string): Promise<Levels> => {
    const state = await rpc.room_state.fullState({room_id: roomId})
    const content = state.filter(isObject).find(({type, state_key}) => type === POWER_LEVELS && state_key === '')?.content
    if (!isObject(content)) throw new Error('The server didn’t say who has which role.')
    return {...content, users: isObject(content.users) ? content.users : {}}
  }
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
        remove: levels.kick, ban: levels.ban, delete: levels.redact, change: Math.max(toSend('m.room.name'), toSend('m.room.avatar')), roles: toSend(POWER_LEVELS),
      }
      return who => (Object.keys(needed) as Power[]).filter(power => (typeof who === 'string' ? LEVEL[who] : who.level) >= needed[power])
    },
    setRole: async (roomId, {id: personId, name, level}, role) => {
      const change = (lastRole.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const now = await within(ANSWERED_WITHIN_MS, levelsIn(roomId), 'The server doesn’t answer, so nothing was changed. Try again later.')
        // Old rooms may have numbers as text.
        if (Number(now.users[personId] ?? now.users_default ?? 0) !== level) throw new Error(`The role of ${name} has changed meanwhile. Look at it again.`)
        // It carries everybody's role, so one that arrives late puts back what was changed after it.
        const sent = rpc.room_state.sendEvent({room_id: roomId, event_type: POWER_LEVELS, state_key: '', content: {...now, users: {...now.users, [personId]: LEVEL[role]}}})
        await within(ANSWERED_WITHIN_MS, sent, `The server doesn’t answer, so it isn’t known whether the role of ${name} was changed. It may still change later, and that would undo any role you change here before then. Wait a while, then look again.`)
        await until(() => rpc.members.member({room_id: roomId, user_id: personId}).then(member => member?.power_level === LEVEL[role], () => false), KNOWN_WITHIN_MS)
      })
      lastRole.set(roomId, change)
      await change
    },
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

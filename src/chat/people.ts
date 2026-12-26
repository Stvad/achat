import type {MembershipView, MemberView} from '@/engine/generated/protocol'
import type {ChatApi, Person, Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {follow} from './follow'
import {tellApart} from './lookalike'
import {personIn} from './rooms'

type Profile = Pick<MemberView, 'user_id'> & Partial<Pick<MemberView, 'display_name' | 'avatar_url'>>

export const toPerson = ({user_id: id, display_name, avatar_url}: Profile, me: string): Person =>
  ({id, name: display_name || id, me: id === me, picture: avatar_url ?? null})

export const LEVEL: Record<Role, number> = {admin: 100, moderator: 50, member: 0}
const roleOf = (level: number): RoomPerson['role'] => (level >= LEVEL.admin ? 'admin' : level >= LEVEL.moderator ? 'moderator' : null)

const FOUND = 20

export const createPeople = ({engine, engine: {rpc}, userId, rooms}: ChatCore): ChatApi['people'] => {
  const membersOf = async (roomId: string, memberships: MembershipView[]): Promise<RoomPerson[]> => {
    const members = await rpc.members.list({room_id: roomId, memberships})
    const names = tellApart(members.map(({user_id: id, display_name}) => ({id, name: display_name})))
    return members
      .map(member => ({
        ...toPerson(member, userId), name: names.get(member.user_id)!, role: roleOf(member.power_level), level: member.power_level,
        invited: member.membership === 'invite', banned: member.membership === 'ban',
      }))
      .sort((a, b) => Number(a.invited) - Number(b.invited) || b.level - a.level || a.name.localeCompare(b.name))
  }
  return {
    me: userId,
    inRoom: roomId => membersOf(roomId, ['join', 'invite']),
    banned: roomId => membersOf(roomId, ['ban']),
    watch: (roomId, changed) => {
      const members = follow(engine, () => rpc.members.subscribe({room_id: roomId}), () => {}, changed)
      members.started.catch(error => console.warn('Changes to who is in the room aren’t followed', error))
      return members.stop
    },
    known: async () => {
      const chats = new Map<string, string>()
      for (const room of rooms()) {
        const id = personIn(room)
        if (room.state === 'joined' && id) chats.set(id, room.room_id)
      }
      // Not the chat's name, which either of you can set to anything.
      const people = await Promise.all([...chats].map(async ([id, roomId]) =>
        toPerson(await rpc.members.member({room_id: roomId, user_id: id}).catch(() => null) ?? {user_id: id}, userId)))
      return people.sort((a, b) => a.name.localeCompare(b.name))
    },
    find: async text => {
      const {results} = await rpc.account.searchUserDirectory({term: text, limit: FOUND})
      return results.map(person => toPerson(person, userId)).filter(({me}) => !me)
    },
    profile: async id => toPerson(await rpc.account.userProfile({user_id: id}), userId),
    invite: async (roomId, personId) => {
      await rpc.rooms.invite({room_id: roomId, user_id: personId})
    },
    remove: async (roomId, personId) => {
      await rpc.members.kick({room_id: roomId, user_id: personId})
    },
    ban: async (roomId, personId) => {
      await rpc.members.ban({room_id: roomId, user_id: personId})
    },
    unban: async (roomId, personId) => {
      await rpc.members.unban({room_id: roomId, user_id: personId})
    },
  }
}

import type {MemberView} from '@/engine/generated/protocol'
import type {Acquaintance, ChatApi, Person, RoomPerson} from './api'
import type {ChatCore} from './core'
import {follow} from './follow'
import {tellApart} from './lookalike'
import {personIn} from './rooms'

type Profile = Pick<MemberView, 'user_id'> & Partial<Pick<MemberView, 'display_name' | 'avatar_url'>>

export const toPerson = ({user_id: id, display_name, avatar_url}: Profile, me: string): Person =>
  ({id, name: display_name || id, me: id === me, picture: avatar_url ?? null})

const MODERATOR = 50
const ADMIN = 100
const roleOf = (level: number): RoomPerson['role'] => (level >= ADMIN ? 'admin' : level >= MODERATOR ? 'moderator' : null)

const FOUND = 20
/** The server may have to be asked for each room, and nobody means a stranger from a public one. */
const MET_ROOMS = 30
const MET_PEOPLE = 50

export const createPeople = ({engine, engine: {rpc}, userId, rooms}: ChatCore): ChatApi['people'] => ({
  me: userId,
  inRoom: async roomId => {
    const members = await rpc.members.list({room_id: roomId, memberships: ['join', 'invite']})
    const names = tellApart(members.map(({user_id: id, display_name}) => ({id, name: display_name})))
    return members
      .map(member => ({...toPerson(member, userId), name: names.get(member.user_id)!, role: roleOf(member.power_level), level: member.power_level, invited: member.membership === 'invite'}))
      .sort((a, b) => Number(a.invited) - Number(b.invited) || b.level - a.level || a.name.localeCompare(b.name))
  },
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
  met: async () => {
    const latest = rooms().filter(room => room.state === 'joined' && room.room_kind !== 'space')
      .sort((a, b) => (b.latest_event?.timestamp ?? 0) - (a.latest_event?.timestamp ?? 0)).slice(0, MET_ROOMS)
    const inEach = await Promise.all(latest.map(async ({room_id: roomId}) =>
      ({roomId, members: await rpc.members.list({room_id: roomId, memberships: ['join']}).catch(() => [])})))
    const met = new Map<string, Acquaintance & {roomIds: string[]}>()
    for (const {roomId, members} of inEach) {
      if (members.length > MET_PEOPLE) continue
      for (const member of members) {
        const person = met.get(member.user_id) ?? {...toPerson(member, userId), roomIds: []}
        person.roomIds.push(roomId)
        met.set(member.user_id, person)
      }
    }
    met.delete(userId)
    const names = tellApart([...met.values()])
    return [...met.values()].map(person => ({...person, name: names.get(person.id)!})).sort((a, b) => a.name.localeCompare(b.name))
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
})

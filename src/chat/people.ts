import type {MembershipView, MemberView} from '@/engine/generated/protocol'
import type {Acquaintance, ChatApi, Person, Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {follow} from './follow'
import {inviting, isNobody, whyUnsure} from './inviting'
import {tellApart} from './lookalike'
import {personIn} from './rooms'

type Profile = Pick<MemberView, 'user_id'> & Partial<Pick<MemberView, 'display_name' | 'avatar_url'>>

export const toPerson = ({user_id: id, display_name, avatar_url}: Profile, me: string): Person =>
  ({id, name: display_name || id, me: id === me, picture: avatar_url ?? null})

export const LEVEL: Record<Role, number> = {admin: 100, moderator: 50, member: 0}
const roleOf = (level: number): RoomPerson['role'] => (level >= LEVEL.admin ? 'admin' : level >= LEVEL.moderator ? 'moderator' : null)

const IN_ROOM: MembershipView[] = ['join', 'invite']
const FOUND = 20
/** A room's members may have to come from the server, all of them. So only the latest rooms, none that's open to
 *  everybody, a few at a time, and none that keeps the others waiting. */
const MET_ROOMS = 30
const AT_ONCE = 6
const ROOM_MS = 4000
/** In a bigger one, most are strangers. */
const MET_PEOPLE = 50
const REMEMBERED_MS = 60_000

/** `otherwise` if it fails or takes too long. */
export const inTime = <T>(work: Promise<T>, otherwise: T | Promise<T>, ms: number): Promise<T> =>
  Promise.race([work.catch(() => otherwise), new Promise<T>(resolve => { setTimeout(resolve, ms, otherwise) })])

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
  let met: {at: number; people: Promise<Acquaintance[]>} | null = null
  const meet = async (): Promise<Acquaintance[]> => {
    const latest = rooms().filter(room => room.state === 'joined' && room.room_kind !== 'space' && room.join_rule !== 'public')
      .sort((a, b) => (b.latest_event?.timestamp ?? 0) - (a.latest_event?.timestamp ?? 0)).slice(0, MET_ROOMS)
    const inEach = new Map<string, MemberView[]>()
    const waiting = latest.map(({room_id: id}) => id)
    await Promise.all(Array.from({length: AT_ONCE}, async () => {
      for (let id = waiting.shift(); id !== undefined; id = waiting.shift())
        inEach.set(id, await inTime(rpc.members.list({room_id: id, memberships: ['join']}), [], ROOM_MS))
    }))
    const ignored = await rpc.account.ignoredUsers().catch(() => [])
    const people = new Map<string, Acquaintance & {roomIds: string[]}>()
    for (const {room_id: roomId} of latest) {
      const members = inEach.get(roomId)!
      if (members.length > MET_PEOPLE) continue
      for (const member of members) {
        const person = people.get(member.user_id) ?? {...toPerson(member, userId), roomIds: []}
        person.roomIds.push(roomId)
        people.set(member.user_id, person)
      }
    }
    for (const id of [userId, ...ignored]) people.delete(id)
    const names = tellApart([...people.values()])
    return [...people.values()].map(person => ({...person, name: names.get(person.id)!})).sort((a, b) => a.name.localeCompare(b.name))
  }
  const profile = async (id: string) => toPerson(await rpc.account.userProfile({user_id: id}), userId)
  return {
    me: userId,
    inRoom: roomId => membersOf(roomId, IN_ROOM),
    former: async (roomId, personId) => {
      const [member, others] = await Promise.all([rpc.members.member({room_id: roomId, user_id: personId}), rpc.members.list({room_id: roomId, memberships: IN_ROOM})])
      if (member?.membership !== 'leave') return null
      const names = tellApart([member, ...others].map(({user_id: id, display_name: name}) => ({id, name})))
      return {...toPerson(member, userId), name: names.get(personId)!}
    },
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
    met: () => {
      if (met && Date.now() - met.at < REMEMBERED_MS) return met.people
      const people = meet()
      met = {at: Date.now(), people}
      return people
    },
    find: async text => {
      const {results} = await rpc.account.searchUserDirectory({term: text, limit: FOUND})
      return results.map(person => toPerson(person, userId)).filter(({me}) => !me)
    },
    profile,
    lookUp: id => profile(id).catch((error: unknown) => {
      if (isNobody(error, id, userId)) return null
      throw new Error(whyUnsure(error, id), {cause: error})
    }),
    invite: async (roomId, personId) => {
      await inviting([personId], userId, rpc.rooms.invite({room_id: roomId, user_id: personId}))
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

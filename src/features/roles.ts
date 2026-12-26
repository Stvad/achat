import {personActionsFacet, type PersonAction, type PersonPlace} from '@/app/extensionPoints'
import type {Power, Role, RoomPerson} from '@/chat/api'

const DOES: Record<Power, string> = {
  remove: 'remove people', ban: 'ban them', delete: 'delete what others wrote', change: 'change the room’s name and picture', roles: 'change who has which role',
}
const listOf = (powers: readonly Power[]): string => {
  const words = powers.map(power => (power === 'ban' && !powers.includes('remove') ? 'ban people' : DOES[power]))
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join('')
}

const TITLE: Record<Role, string> = {admin: 'an admin', moderator: 'a moderator', member: 'an ordinary member'}

/** What a new role means, by the rules of that room. */
export const whatChanges = ({person, role, room, now, then, canTakeBack, others}: {
  person: RoomPerson
  role: Role
  /** Its name. */
  room: string
  now: readonly Power[]
  then: readonly Power[]
  canTakeBack: boolean
  /** Whether someone else there may change roles too. */
  others: boolean
}): string => {
  const [gained, lost] = [then.filter(power => !now.includes(power)), now.filter(power => !then.includes(power))]
  const who = person.me ? 'You' : 'They'
  return [
    person.me ? `Become ${TITLE[role]} of “${room}”?` : `Make ${person.name} (${person.id}) ${TITLE[role]} of “${room}”?`,
    gained.length > 0 && `${who} can then ${listOf(gained)}.`,
    lost.length > 0 && `${who} can then no longer ${listOf(lost)}.`,
    !gained.length && !lost.length && 'In this room that changes nothing about what they may do.',
    person.me && (lost.includes('roles') && !others ? 'Nobody else here can change roles, so nobody could ever give it back to you.' : 'You can’t take this back yourself.'),
    !person.me && !canTakeBack && 'You can’t take this back: only they can give it up.',
  ].filter(Boolean).join(' ')
}

const setRole = async (person: RoomPerson, role: Role, {chat, room, allowed}: PersonPlace): Promise<void> => {
  const [powers, people] = await Promise.all([chat.roomSettings.powers(room.id), chat.people.inRoom(room.id)])
  const question = whatChanges({
    person, role, room: room.name, now: powers(person), then: powers(role), canTakeBack: allowed.canTakeBack(role),
    others: people.some(other => !other.me && !other.invited && powers(other).includes('roles')),
  })
  if (confirm(question)) await chat.roomSettings.setRole(room.id, person.id, role)
}
const giving = (role: Role, label: (person: RoomPerson) => string): PersonAction => ({
  id: `make-${role}`, label, applies: (person, {allowed}) => allowed.roles(person).includes(role), run: (person, place) => setRole(person, role, place),
})

export const rolesFeature = [
  personActionsFacet.of(giving('admin', () => 'Make admin')),
  personActionsFacet.of(giving('moderator', ({me, role}) => (me ? 'Become a moderator instead' : role === 'admin' ? 'Make moderator instead' : 'Make moderator'))),
  personActionsFacet.of(giving('member', ({me, role}) => (me ? 'Give up your role' : `Take away the role of ${role ?? 'moderator'}`))),
  personActionsFacet.of({
    id: 'ban', label: 'Ban from this room', destructive: true, applies: (person, {allowed}) => allowed.ban(person),
    run: async (person, {chat, room}) => {
      const what = person.invited ? 'The invitation is taken back, and they' : 'They’re removed, and'
      if (confirm(`Ban ${person.name} (${person.id}) from “${room.name}”? ${what} can’t come back until someone lifts the ban, not even with an invitation. What they wrote stays, and so does what they’ve already read.`)) await chat.people.ban(room.id, person.id)
    },
  }),
  personActionsFacet.of({
    id: 'unban', label: 'Lift the ban', applies: (person, {allowed}) => allowed.unban(person),
    run: async (person, {chat, room}) => {
      if (confirm(`Let ${person.name} (${person.id}) come back to “${room.name}”? To join, they still need an invitation, unless the room is open to all.`)) await chat.people.unban(room.id, person.id)
    },
  }),
]

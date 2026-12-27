import {actionsFacet, type PersonAction, type Subjects} from '@/app/extensionPoints'
import type {Power, Role, RoomPerson} from '@/chat/api'
import {placeWord} from './placeWord'

const DOES: Record<Power, string> = {
  remove: 'remove people', ban: 'ban them', delete: 'delete what others wrote', change: 'change the room’s name and picture', roles: 'change who has which role',
}
const listOf = (powers: readonly Power[]): string => {
  const words = powers.map(power => (power === 'ban' && !powers.includes('remove') ? 'ban people' : DOES[power]))
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join('')
}

const TITLE: Record<Role, string> = {admin: 'an admin', moderator: 'a moderator', member: 'an ordinary member'}

/** What a new role means, by the rules of that room. */
export const whatChanges = ({person, role, room, now, then, undo}: {
  person: RoomPerson
  role: Role
  /** Its name. */
  room: string
  now: readonly Power[]
  then: readonly Power[]
  /** Who could take it back: whoever is asked, only someone else, or nobody. */
  undo: 'you' | 'someone' | 'nobody'
}): string => {
  const [gained, lost] = [then.filter(power => !now.includes(power)), now.filter(power => !then.includes(power))]
  const who = person.me ? 'You' : 'They'
  return [
    person.me ? `Become ${TITLE[role]} of “${room}”?` : `Make ${person.name} (${person.id}) ${TITLE[role]} of “${room}”?`,
    gained.length > 0 && `${who} can then ${listOf(gained)}.`,
    lost.length > 0 && `${who} can then no longer ${listOf(lost)}.`,
    !gained.length && !lost.length && 'In this room both come with the same rights to remove and ban people, delete messages, and change the room and its roles.',
    undo === 'someone' && 'You can’t take this back yourself.',
    undo === 'nobody' && (person.me ? 'Nobody else here could give it back to you, so this is for good.' : 'You can’t take this back: only they can give it up.'),
  ].filter(Boolean).join(' ')
}

/** Asks about what's true right now: the list on the screen can be from before. */
export const setRole = async (person: RoomPerson, role: Role, {chat, room}: Pick<Subjects['person'], 'chat' | 'room'>): Promise<void> => {
  const [people, powers, {canTakeBack}] = await Promise.all([chat.people.inRoom(room.id), chat.roomSettings.powers(room.id), chat.roomSettings.allowed(room.id)])
  const them = people.find(({id}) => id === person.id)
  if (!them) throw new Error(`${person.name} isn’t here any more.`)
  const others = people.filter(other => !other.me && !other.invited && other.id !== them.id && powers(other).includes('roles'))
  // Nobody can give more than they have, or change someone who has as much.
  const canSomeone = others.some(other => (them.me ? other.level >= them.level : canTakeBack(role, other)))
  const undo = !them.me && canTakeBack(role) ? 'you' : canSomeone ? 'someone' : 'nobody'
  if (!confirm(whatChanges({person: them, role, room: room.name, now: powers(them), then: powers(role), undo}))) return
  await chat.roomSettings.setRole(room.id, them, role)
}
const giving = (role: Role, label: (person: RoomPerson) => string): PersonAction => ({
  about: 'person', id: `make-${role}`, label: ({person}) => label(person), applies: ({person, allowed}) => allowed.roles(person).includes(role), run: at => setRole(at.person, role, at),
})

export const rolesFeature = [
  actionsFacet.of(giving('admin', () => 'Make admin')),
  actionsFacet.of(giving('moderator', ({me, role}) => (me ? 'Become a moderator instead' : role === 'admin' ? 'Make moderator instead' : 'Make moderator'))),
  actionsFacet.of(giving('member', ({me, role}) => (me ? 'Give up your role' : role ? `Take away the role of ${role}` : 'Make an ordinary member'))),
  actionsFacet.of({
    about: 'person', id: 'ban', label: ({room}) => `Ban from this ${placeWord(room)}`, destructive: true, applies: ({person, allowed}) => allowed.ban(person),
    run: async ({person, chat, room}) => {
      const what = person.invited ? 'The invitation is taken back, and they' : 'They’re removed, and'
      if (confirm(`Ban ${person.name} (${person.id}) from “${room.name}”? ${what} can’t come back until someone lifts the ban, not even with an invitation. What they wrote stays, and so does what they’ve already read.`)) await chat.people.ban(room.id, person.id)
    },
  }),
  actionsFacet.of({
    about: 'person', id: 'unban', label: 'Lift the ban', applies: ({person, allowed}) => allowed.unban(person),
    run: async ({person, chat, room}) => {
      if (confirm(`Let ${person.name} (${person.id}) come back to “${room.name}”? To join, they still need an invitation, unless the room is open to all.${person.role ? ` They’re still ${TITLE[person.role]} then.` : ''}`)) await chat.people.unban(room.id, person.id)
    },
  }),
]

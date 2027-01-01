import {ask, type Question} from '@/app/ask'
import {actionsFacet, type PersonAction, type Subjects} from '@/app/extensionPoints'
import type {Power, Role, RoomPerson} from '@/chat/api'
import {placeWord} from './placeWord'
import {whom} from './whom'

const DOES: Record<Power, string> = {
  remove: 'remove people', ban: 'ban them', delete: 'delete what others wrote', change: 'change the name and picture', roles: 'change who has which role',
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
}): Question => {
  const [gained, lost] = [then.filter(power => !now.includes(power)), now.filter(power => !then.includes(power))]
  const who = person.me ? 'You' : 'They'
  const {name, id} = whom(person)
  const about = [
    gained.length > 0 && `${who} can then ${listOf(gained)}.`,
    lost.length > 0 && `${who} can then no longer ${listOf(lost)}.`,
    !gained.length && !lost.length && 'Here the new role allows the same as the one before.',
    undo === 'someone' && 'You can’t take this back yourself.',
    undo === 'nobody' && (person.me ? 'Nobody else here could give it back to you, so this is for good.' : 'You can’t take this back: only they can give it up.'),
  ]
  const isForGood = undo !== 'you'
  return person.me ? {title: role === 'member' ? `Give up your role in “${room}”?` : `Become ${TITLE[role]} of “${room}”?`, about, yes: role === 'member' ? 'Give up your role' : `Become ${TITLE[role]}`, isForGood}
    : {title: role === 'member' ? `Take away the role of ${name} in “${room}”?` : `Make ${name} ${TITLE[role]} of “${room}”?`, id, about, yes: role === 'member' ? 'Take the role away' : `Make ${role}`, isForGood}
}

/** Asks about what's true right now: the list on the screen can be from before. */
export const setRole = async (person: RoomPerson, role: Role, {chat, room}: Pick<Subjects['person'], 'chat' | 'room'>): Promise<void> => {
  let them!: RoomPerson
  const question = async () => {
    const [people, powers, {canTakeBack}] = await Promise.all([chat.people.inRoom(room.id), chat.roomSettings.powers(room.id), chat.roomSettings.allowed(room.id)])
    const found = people.find(({id}) => id === person.id)
    if (!found) throw new Error(`${person.name} isn’t here any more.`)
    them = found
    const others = people.filter(other => !other.me && !other.invited && other.id !== them.id && powers(other).includes('roles'))
    // Nobody can give more than they have, or change someone who has as much.
    const canSomeone = others.some(other => (them.me ? other.level >= them.level : canTakeBack(role, other)))
    const undo = !them.me && canTakeBack(role) ? 'you' : canSomeone ? 'someone' : 'nobody'
    return whatChanges({person: them, role, room: room.name, now: powers(them), then: powers(role), undo})
  }
  if (await ask(question)) await chat.roomSettings.setRole(room.id, them, role)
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
      const {name, id} = whom(person)
      if (await ask({title: `Ban ${name} from “${room.name}”?`, id, about: person.invited ? ['The invitation is taken back, and they can’t join until someone lifts the ban, not even with another one.']
        : ['They’re removed, and can’t come back until someone lifts the ban, not even with an invitation.', 'What they wrote stays, and so does what they’ve already read.'], yes: 'Ban', isForGood: true})) await chat.people.ban(room.id, person.id)
    },
  }),
  actionsFacet.of({
    about: 'person', id: 'unban', label: 'Lift the ban', applies: ({person, allowed}) => allowed.unban(person),
    run: async ({person, chat, room}) => {
      const {name, id} = whom(person)
      if (await ask({title: `Let ${name} come back to “${room.name}”?`, id, about: ['To join, they still need an invitation, unless it’s open to all.', person.role && `They’re still ${TITLE[person.role]} then.`], yes: 'Lift the ban'})) await chat.people.unban(room.id, person.id)
    },
  }),
]

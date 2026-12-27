import {composerSuggestersFacet, roomStatusFacet, type ComposerSuggestion} from '@/app/extensionPoints'
import type {ChatApi, Person} from '@/chat/api'
import {DraftTellsEveryone} from './tellsEveryone'

const MOST = 20

/** What `shared/markdown.ts` takes for code or an address, or leaves out. Nobody is mentioned by words with that in them. */
const UNMENTIONABLE = /`|https?:\/\/|[\r\u2028\u2029\uE000-\uF7FF]/

/** People whose name has a word starting with `query`, or whose id does. */
export const suggestPeople = (people: readonly Person[], query: string): ComposerSuggestion[] => {
  const wanted = query.toLowerCase()
  const matches = ({id, name}: Person) => [...name.toLowerCase().split(/\s+/), id.slice(1).toLowerCase()].some(word => word.startsWith(wanted))
  return people.filter(person => !person.me && matches(person)).slice(0, MOST).map(({id, name: whole}) => {
    // Spaces at its ends don't survive sending.
    const name = whole.trim()
    // A name that could be someone else's comes with the id. Then the id alone says who is meant.
    const words = !name || name.includes(id) || UNMENTIONABLE.test(name) ? id : `@${name}`
    return {id, label: whole, text: `${words} `, mention: {userId: id, text: words}}
  })
}

const EVERYONE = '@room'
/** What other apps call it, for whoever is used to those. */
const NAMES_FOR_EVERYONE = ['room', 'everyone', 'all', 'here', 'channel']

/** Everyone comes last, so that Enter in a hurry picks one person. */
export const suggest = async (query: string, roomId: string, chat: ChatApi): Promise<ComposerSuggestion[]> => {
  const isForEveryone = NAMES_FOR_EVERYONE.some(name => name.startsWith(query.toLowerCase()))
  const [people, may] = await Promise.all([chat.people.inRoom(roomId), isForEveryone && chat.roomSettings.mayMentionEveryone(roomId).catch(() => false)])
  const there = people.filter(({invited}) => !invited)
  const suggestions = suggestPeople(there, query)
  // With one other person, their name says the same.
  return may && there.length > 2 ? [...suggestions, {id: EVERYONE, label: EVERYONE, detail: `Everyone here, ${there.length} people`, text: `${EVERYONE} `}] : suggestions
}

export const mentionsFeature = [
  roomStatusFacet.of({id: 'tells-everyone', Component: DraftTellsEveryone}),
  composerSuggestersFacet.of({
    id: 'people', trigger: /(?<=^|[\s(])@([^\s@]*)$/,
    suggest: ([, query], roomId, chat) => suggest(query, roomId, chat),
  }),
]

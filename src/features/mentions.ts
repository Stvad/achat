import {composerSuggestersFacet, type ComposerSuggestion} from '@/app/extensionPoints'
import type {ChatApi, Person} from '@/chat/api'

const MOST = 20

/** People whose name has a word starting with `query`, or whose id does. */
export const suggestPeople = (people: readonly Person[], query: string): ComposerSuggestion[] => {
  const wanted = query.toLowerCase()
  const matches = ({id, name}: Person) => [...name.toLowerCase().split(/\s+/), id.slice(1).toLowerCase()].some(word => word.startsWith(wanted))
  return people.filter(person => !person.me && matches(person)).slice(0, MOST).map(({id, name}) => {
    // A name that could be someone else's comes with the id. Then the id alone says who is meant.
    const words = name.includes(id) ? id : `@${name}`
    return {id, label: name, text: `${words} `, mention: {userId: id, text: words}}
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
  composerSuggestersFacet.of({
    id: 'people', trigger: /(?<=^|[\s(])@([^\s@]*)$/,
    suggest: ([, query], roomId, chat) => suggest(query, roomId, chat),
  }),
]

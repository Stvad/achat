import {composerSuggestersFacet, type ComposerSuggestion} from '@/app/extensionPoints'
import type {Person} from '@/chat/api'

const MOST = 20

/** People whose name has a word starting with `query`, or whose id does. */
export const suggestPeople = (people: readonly Person[], query: string, before: string): ComposerSuggestion[] => {
  const wanted = query.toLowerCase()
  const matches = ({id, name}: Person) => [...name.toLowerCase().split(/\s+/), id.slice(1).toLowerCase()].some(word => word.startsWith(wanted))
  return people.filter(person => !person.me && matches(person)).slice(0, MOST).map(({id, name}) => {
    // A name that could be someone else's comes with the id. Then the id alone says who is meant.
    const words = name.includes(id) ? id : `@${name}`
    return {id, label: name, text: `${before}${words} `, mention: {userId: id, text: words}}
  })
}

export const mentionsFeature = [
  composerSuggestersFacet.of({
    id: 'people', trigger: /(^|[\s(])@([^\s@]*)$/,
    suggest: async ([, before, query], roomId, chat) => suggestPeople(await chat.people.inRoom(roomId), query, before),
  }),
]

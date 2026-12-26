import {composerSuggestersFacet, type ComposerSuggestion} from '@/app/extensionPoints'
import type {Person} from '@/chat/api'

const MOST = 20

/** People whose name has a word starting with `query`, or whose id does. */
export const suggestPeople = (people: readonly Person[], query: string, before: string): ComposerSuggestion[] => {
  const wanted = query.toLowerCase()
  const matches = ({id, name}: Person) => [...name.toLowerCase().split(/\s+/), id.slice(1).toLowerCase()].some(word => word.startsWith(wanted))
  const sameName = (name: string) => people.filter(person => person.name === name).length > 1
  return people.filter(person => !person.me && matches(person)).slice(0, MOST).map(({id, name}) => {
    // Two people with one name need words that tell them apart, or the wrong one could be meant.
    const words = sameName(name) || name === id ? id : `@${name}`
    return {id, label: name, detail: sameName(name) ? id : undefined, text: `${before}${words} `, mention: {userId: id, text: words}}
  })
}

export const mentionsFeature = [
  composerSuggestersFacet.of({
    id: 'people', trigger: /(^|[\s(])@([^\s@]*)$/,
    suggest: async ([, before, query], roomId, chat) => suggestPeople(await chat.people.inRoom(roomId), query, before),
  }),
]

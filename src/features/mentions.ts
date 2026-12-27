import {composerSuggestersFacet, type ComposerSuggestion} from '@/app/extensionPoints'
import type {Person} from '@/chat/api'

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

export const mentionsFeature = [
  composerSuggestersFacet.of({
    id: 'people', trigger: /(?<=^|[\s(])@([^\s@]*)$/,
    suggest: async ([, query], roomId, chat) => suggestPeople((await chat.people.inRoom(roomId)).filter(({invited}) => !invited), query),
  }),
]

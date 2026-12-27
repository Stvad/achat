import {nameOf} from './names'

/** Names that look the same come out the same, except for look-alike letters of different alphabets. */
const seen = (name: string) => name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** These can make a name read as another one. */
const REORDERING = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/
/** Poses as an id, or as the reader, whom the app calls “You”. */
const isOdd = (name: string) => seen(name).includes('@') || seen(name) === 'you' || REORDERING.test(name)

interface Named {
  id: string
  name: string | null
}
/** Whether somebody could be taken for another one of `people`, where the same one may come more than once. */
export const mixedUpAmong = (people: readonly Named[]): ((name: string | null) => boolean) => {
  /** The ids behind each name, shared by names that look the same. */
  const idsOf = new Map<string, Set<string>>()
  const bySeen = new Map<string, Set<string>>()
  for (const {id, name} of people) {
    if (!name) continue
    let ids = idsOf.get(name)
    if (!ids) {
      ids = bySeen.get(seen(name)) ?? new Set()
      bySeen.set(seen(name), ids)
      idsOf.set(name, ids)
    }
    ids.add(id)
  }
  const mixedUp = new Set([...idsOf].flatMap(([name, ids]) => (ids.size > 1 || isOdd(name) ? name : [])))
  return name => name !== null && mixedUp.has(name)
}

/** Anyone can take any name, so where two people could be mixed up the id tells them apart. */
export const tellApart = (people: readonly Named[]): ReadonlyMap<string, string> => {
  const isMixedUp = mixedUpAmong(people)
  return new Map(people.map(({id, name}) => [id, nameOf(id, name, isMixedUp(name))]))
}

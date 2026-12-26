import {nameOf} from './names'

/** Names that look the same come out the same, except for look-alike letters of different alphabets. */
const seen = (name: string) => name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** These can make a name read as another one. */
const REORDERING = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/
/** Poses as an id, or as the reader, whom the app calls “You”. */
const isOdd = (name: string) => seen(name).includes('@') || seen(name) === 'you' || REORDERING.test(name)

/** Anyone can take any name, so where two people could be mixed up the id tells them apart. */
export const tellApart = (people: readonly {id: string; name: string | null}[]): ReadonlyMap<string, string> => {
  const counts = new Map<string, number>()
  for (const {name} of people) if (name) counts.set(seen(name), (counts.get(seen(name)) ?? 0) + 1)
  return new Map(people.map(({id, name}) => [id, nameOf(id, name, !!name && (counts.get(seen(name))! > 1 || isOdd(name)))]))
}

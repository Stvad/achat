import {forgetKeptIds} from './keptIds'
import type {Receipt} from './receipts'

/** Then the user and the room or thread. */
const KIND = 'achat.receipts'
const MOST_PLACES = 200
/** In each, those who have read something last. */
const MOST_PEOPLE = 30

/** For signing out. */
export const forgetReceipts = forgetKeptIds(KIND)

type InPlace = Map<string, readonly Receipt[]>
const newestOf = (all: readonly Receipt[]): number => Math.max(0, ...all.map(({at}) => at ?? 0))
const newestIn = (all: InPlace): number => newestOf([...all.values()].flat())
const read = (key: string): InPlace => {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key)!)
    const all: InPlace = new Map()
    for (const row of Array.isArray(rows) ? rows as unknown[] : []) {
      const [personId, eventId, at, isPlaced] = Array.isArray(row) ? row as unknown[] : []
      if (typeof personId !== 'string' || typeof eventId !== 'string' || (typeof at !== 'number' && at !== null)) continue
      all.set(personId, [...all.get(personId) ?? [], {eventId, at, isPlaced: isPlaced === true}])
    }
    return all
  } catch {
    return new Map()
  }
}

/** Receipts, for the next start. The engine has them too, but doesn't tell of one once the person has sent something. */
export const createKeptReceipts = (userId: string) => {
  const mine = `${KIND} ${userId} `
  /** When the newest one was sent, by place. */
  const newest = new Map<string, number>()
  const drop = (place: string) => {
    newest.delete(place)
    localStorage.removeItem(mine + place)
  }
  const dropOldest = () => {
    if (newest.size > MOST_PLACES) [...newest].sort(([, one], [, other]) => one - other).slice(0, -MOST_PLACES).forEach(([place]) => drop(place))
  }
  return {
    all: (): Map<string, InPlace> => {
      const found = new Map(Object.keys(localStorage).filter(key => key.startsWith(mine)).map(key => [key.slice(mine.length), read(key)]))
      found.forEach((all, place) => newest.set(place, newestIn(all)))
      dropOldest()
      return new Map([...found].filter(([place]) => newest.has(place)))
    },
    keep: (place: string, all: InPlace) => {
      const people = [...all].sort(([, one], [, other]) => newestOf(other) - newestOf(one)).slice(0, MOST_PEOPLE)
      try {
        localStorage.setItem(mine + place, JSON.stringify(people.flatMap(([personId, own]) => own.map(({eventId, at, isPlaced}) => [personId, eventId, at, ...(isPlaced ? [true] : [])]))))
        newest.set(place, newestIn(all))
        dropOldest()
      } catch {
        drop(place) // The device is full, and drafts need the room more. An old one would say too little later.
      }
    },
  }
}

import {forgetKeptIds} from './keptIds'
import type {ToldRead} from './reading'

/** Then the user and the room. */
const KIND = 'achat.receipts'
const MOST_ROOMS = 200
/** In each, those who have read something last. */
const MOST_PEOPLE = 30

/** For signing out. */
export const forgetReceipts = forgetKeptIds(KIND)

type InRoom = Map<string, readonly ToldRead[]>
const newestOf = (all: readonly ToldRead[]): number => Math.max(0, ...all.map(({at}) => at ?? 0))
const read = (key: string): InRoom => {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key)!)
    const all = (Array.isArray(rows) ? rows : []).flatMap((row: unknown) => {
      const [personId, eventId, at, isForAll] = Array.isArray(row) ? row as unknown[] : []
      return typeof personId === 'string' && typeof eventId === 'string' && (typeof at === 'number' || at === null) ? [{personId, eventId, at, isForAll: isForAll === true}] : []
    })
    return new Map([...Map.groupBy(all, ({personId}) => personId)].map(([personId, own]) => [personId, own.map(({eventId, at, isForAll}) => ({eventId, at, isForAll}))]))
  } catch {
    return new Map()
  }
}

/** The receipts of others, for the next start. The engine has them too, but doesn't tell of one once the person has sent something. */
export const createKeptReceipts = (userId: string) => {
  const mine = `${KIND} ${userId} `
  /** Which rooms are there, the one with the oldest news first. */
  let rooms: string[] = []
  const drop = () => { while (rooms.length > MOST_ROOMS) localStorage.removeItem(mine + rooms.shift()!) }
  return {
    all: (): Map<string, InRoom> => {
      const found = Object.keys(localStorage).filter(key => key.startsWith(mine)).map(key => [key.slice(mine.length), read(key)] as const)
        .sort(([, one], [, other]) => newestOf([...one.values()].flat()) - newestOf([...other.values()].flat()))
      rooms = found.map(([roomId]) => roomId)
      drop()
      return new Map(found.slice(-MOST_ROOMS))
    },
    keep: (roomId: string, all: InRoom) => {
      const people = [...all].sort(([, one], [, other]) => newestOf(other) - newestOf(one)).slice(0, MOST_PEOPLE)
      rooms = [...rooms.filter(id => id !== roomId), roomId]
      drop()
      try {
        localStorage.setItem(mine + roomId, JSON.stringify(people.flatMap(([personId, own]) => own.map(({eventId, at, isForAll}) => [personId, eventId, at, ...(isForAll ? [true] : [])]))))
      } catch {
        // The device is full, and drafts need the room more. An older one would say too little later.
        localStorage.removeItem(mine + roomId)
      }
    },
  }
}

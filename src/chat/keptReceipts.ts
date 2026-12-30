import {forgetKeptIds} from './keptIds'
import type {ToldRead} from './reading'

/** Then the user and the room. */
const KIND = 'achat.receipts'
const MOST_ROOMS = 300
/** In each, those who have read something last. */
const MOST_PEOPLE = 50

/** For signing out. */
export const forgetReceipts = forgetKeptIds(KIND)

type InRoom = ReadonlyMap<string, ToldRead>
const newest = (all: InRoom): number => Math.max(0, ...[...all.values()].map(({at}) => at ?? 0))
const read = (key: string): InRoom => {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(key)!)
    return new Map((Array.isArray(all) ? all : []).flatMap((one: unknown) => {
      const [personId, eventId, at] = Array.isArray(one) ? one as unknown[] : []
      return typeof personId === 'string' && typeof eventId === 'string' && (typeof at === 'number' || at === null) ? [[personId, {eventId, at}] as const] : []
    }))
  } catch {
    return new Map()
  }
}

/** The receipts of others, for the next start. The engine has them too, but doesn't tell of one once the person has sent something. */
export const createKeptReceipts = (userId: string) => {
  const mine = `${KIND} ${userId} `
  return {
    all: (): Map<string, Map<string, ToldRead>> => {
      const found = Object.keys(localStorage).filter(key => key.startsWith(mine)).map(key => [key.slice(mine.length), new Map(read(key))] as const).sort(([, one], [, other]) => newest(other) - newest(one))
      found.splice(MOST_ROOMS).forEach(([roomId]) => localStorage.removeItem(mine + roomId))
      return new Map(found)
    },
    keep: (roomId: string, all: InRoom) => {
      try {
        localStorage.setItem(mine + roomId, JSON.stringify([...all].sort(([, one], [, other]) => (other.at ?? 0) - (one.at ?? 0)).slice(0, MOST_PEOPLE).map(([personId, {eventId, at}]) => [personId, eventId, at])))
      } catch {
        // The device is full, and drafts need the room more.
      }
    },
  }
}

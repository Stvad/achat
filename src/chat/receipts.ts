import type {ReceiptNews} from '@/engine/receiptWatch'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createKeptReceipts} from './keptReceipts'
import {placeOf} from './timeline'

/** What somebody has said themselves that they've read, and when. */
export interface Receipt {
  eventId: string
  at: number | null
  /** This is in the list, or was. Others can be for something that it doesn't show, such as a reaction. */
  isPlaced: boolean
}
/** By person. All are true, because nobody takes back that they've read something. So whoever has several is at the one that's furthest. */
export type Receipts = ReadonlyMap<string, readonly Receipt[]>

/** Of those that aren't placed. */
const MOST_WAITING = 3
const furthest = (all: readonly Receipt[], indexes: ReadonlyMap<string | null, number>): Receipt[] =>
  all.filter(({isPlaced}) => isPlaced).toSorted((one, other) => (indexes.get(other.eventId) ?? -1) - (indexes.get(one.eventId) ?? -1)).slice(0, 1)

/**
 * The receipts of others, as the server sent them, by place (`placeOf`). In its lists the engine has one sign for each person instead, and whatever
 * they send moves that to the last thing there. So nothing else says what they've read.
 */
export const createReceipts = (userId: string, onDispose: (act: () => void) => void) => {
  const kept = createKeptReceipts(userId)
  const all = kept.all()
  let isOver = false
  onDispose(() => { isOver = true })
  const keep = (place: string) => { if (!isOver) kept.keep(place, all.get(place)!) }
  return {
    in: (roomId: string, threadId: string | null): Receipts | undefined => all.get(placeOf(roomId, threadId)),
    /** Says in which rooms there's something new. */
    hear: (news: readonly ReceiptNews[]): ReadonlySet<string> => {
      const [rooms, places] = [new Set<string>(), new Set<string>()]
      for (const {roomId, personId, eventId, at, threadId} of news) {
        if (personId === userId) continue
        const place = placeOf(roomId, threadId)
        const there = all.get(place) ?? new Map<string, readonly Receipt[]>()
        const known = there.get(personId) ?? []
        if (known.some(one => one.eventId === eventId || (at !== null && one.at === at))) continue // the server says it again
        const waiting = [...known.filter(({isPlaced}) => !isPlaced), {eventId, at, isPlaced: false}].slice(-MOST_WAITING)
        all.set(place, there.set(personId, [...known.filter(({isPlaced}) => isPlaced), ...waiting]))
        rooms.add(roomId)
        places.add(place)
      }
      places.forEach(keep)
      return rooms
    },
    /**
     * Finds out where they are in a list that goes up to the newest message. Of what it doesn't show, the engine's sign says it: as long as that has the
     * time of the receipt, it's at the last thing before that. It has another time once they've sent something, or if it was there before.
     */
    settle: (roomId: string, threadId: string | null, items: readonly TimelineItemView[]) => {
      const place = placeOf(roomId, threadId)
      const there = all.get(place)
      if (!there || [...there.values()].every(own => own.every(({isPlaced}) => isPlaced))) return
      const indexes = new Map(items.map(({event_id: id}, i) => [id, i]))
      const signs = new Map(items.flatMap(({event_id: id, read_timestamps: times}) => Object.entries(times).map(([personId, at]) => [`${personId} ${at}`, id])))
      let isNews = false
      there.forEach((own, personId) => {
        const now = own.map(one => {
          const eventId = one.isPlaced ? null : indexes.has(one.eventId) ? one.eventId : signs.get(`${personId} ${one.at}`)
          return eventId ? {...one, eventId, isPlaced: true} : one
        })
        if (now.every((one, i) => one === own[i])) return
        isNews = true
        there.set(personId, [...furthest(now, indexes), ...now.filter(({isPlaced}) => !isPlaced)])
      })
      if (isNews) keep(place)
    },
  }
}

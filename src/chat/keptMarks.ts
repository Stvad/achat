/** Up to where a thread was read here, as long as the server hasn't been told. */
export interface KeptMark {
  eventId: string
  at: number
  /** See `Mark` in `reading.ts`. Without it, it could be shared against somebody's choice. */
  isPrivate: boolean
}

/** Then the user, the room and the thread. Each has a key of its own, because marking a room can be hundreds. */
const KEY = 'achat.mark '
const keysWith = (start: string) => Object.keys(localStorage).filter(key => key.startsWith(start))

/** For signing out. */
export const forgetMarks = async (): Promise<void> => keysWith(KEY).forEach(key => localStorage.removeItem(key))

const read = (key: string): KeptMark | null => {
  try {
    const {eventId, at, isPrivate} = JSON.parse(localStorage.getItem(key)!) as Partial<Record<keyof KeptMark, unknown>>
    return typeof eventId === 'string' && typeof at === 'number' && typeof isPrivate === 'boolean' ? {eventId, at, isPrivate} : null
  } catch {
    return null
  }
}

/** What was read in threads and still has to be told, for when achat is closed before that. By place (`placeOf`). */
export const createKeptMarks = (userId: string) => {
  const mine = `${KEY}${userId} `
  return {
    all: (): (readonly [place: string, KeptMark])[] => keysWith(mine).flatMap(key => {
      const mark = read(key)
      return mark ? [[key.slice(mine.length), mark] as const] : []
    }),
    /** Done when this returns, because achat can be closed right then. */
    keep: (place: string, {eventId, at, isPrivate}: KeptMark) => {
      try {
        localStorage.setItem(mine + place, JSON.stringify({eventId, at, isPrivate}))
      } catch (error) {
        console.warn('What was read isn’t kept', error)
      }
    },
    /** Unless another tab has kept a later one there. */
    forget: (place: string, eventId: string) => { if (read(mine + place)?.eventId === eventId) localStorage.removeItem(mine + place) },
  }
}

/** Up to where a thread was read here, until the engine has heard of it from the server. */
export interface KeptMark {
  eventId: string
  at: number
  /** The server was told. That isn't enough to forget it: if the room was read up to the same message, the server can pass on
   *  only that (MSC4102), and then the engine takes the thread for unread. */
  isTold?: boolean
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
    const {eventId, at, isPrivate, isTold} = JSON.parse(localStorage.getItem(key)!) as Partial<Record<keyof KeptMark, unknown>>
    return typeof eventId === 'string' && typeof at === 'number' && typeof isPrivate === 'boolean' ? {eventId, at, isPrivate, isTold: isTold === true} : null
  } catch {
    return null
  }
}

/** What was read in threads that the engine hasn't heard of, for when achat is closed before that. By place (`placeOf`). */
export const createKeptMarks = (userId: string) => {
  const mine = `${KEY}${userId} `
  /** Another tab can have kept a later one there. */
  const isStill = (place: string, eventId: string) => read(mine + place)?.eventId === eventId
  /** Done when this returns, because achat can be closed right then. */
  const keep = (place: string, {eventId, at, isPrivate, isTold}: KeptMark) => {
    try {
      localStorage.setItem(mine + place, JSON.stringify({eventId, at, isPrivate, isTold}))
    } catch (error) {
      console.warn('What was read isn’t kept', error)
    }
  }
  return {
    all: (): (readonly [place: string, KeptMark])[] => keysWith(mine).flatMap(key => {
      const mark = read(key)
      return mark ? [[key.slice(mine.length), mark] as const] : []
    }),
    keep,
    setTold: (place: string, mark: KeptMark) => { if (isStill(place, mark.eventId)) keep(place, {...mark, isTold: true}) },
    forget: (place: string, eventId: string) => { if (isStill(place, eventId)) localStorage.removeItem(mine + place) },
  }
}

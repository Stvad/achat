import {fieldsOf} from './raw'

/** What was last found out about a chat with one person. */
export interface KeptReached {
  /** When this person's last message was sent that the other one has read. 0 if none is known. */
  readUpTo: number
  /** What the engine calls the last thing in the chat, and when the message was sent that it stands for: with an edit, they're two events. */
  last: {id: string; at: number} | null
}

/** Then the user and the room. Each has a key of its own, because they change one at a time. */
const KEY = 'achat.reached '
/** For any others it's found out anew with each start. */
const MOST = 500
const keysWith = (start: string) => Object.keys(localStorage).filter(key => key.startsWith(start))

/** For signing out. */
export const forgetReached = async (): Promise<void> => keysWith(KEY).forEach(key => localStorage.removeItem(key))

const read = (key: string): KeptReached | null => {
  try {
    const {readUpTo, last} = fieldsOf(JSON.parse(localStorage.getItem(key)!))
    const {id, at} = fieldsOf(last)
    if (typeof readUpTo !== 'number') return null
    return {readUpTo, last: typeof id === 'string' && typeof at === 'number' ? {id, at} : null}
  } catch {
    return null
  }
}

/** How far messages got, for the next start. Without it, the engine would have to open each chat to say so. */
export const createKeptReached = (userId: string) => {
  const mine = `${KEY}${userId} `
  return {
    all: (): ReadonlyMap<string, KeptReached> => {
      const found = keysWith(mine).flatMap(key => {
        const kept = read(key)
        return kept ? [[key.slice(mine.length), kept] as const] : []
      }).sort(([, one], [, other]) => (other.last?.at ?? 0) - (one.last?.at ?? 0))
      found.splice(MOST).forEach(([roomId]) => localStorage.removeItem(mine + roomId))
      return new Map(found)
    },
    keep: (roomId: string, now: KeptReached) => {
      try {
        localStorage.setItem(mine + roomId, JSON.stringify(now))
      } catch {
        // The device is full, and drafts need the room more. It's found out again.
      }
    },
  }
}

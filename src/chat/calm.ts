import {forgetKeptIds} from './keptIds'
import {fieldsOf} from './raw'

const KIND = 'achat.calm'
/** For signing out. */
export const forgetCalm = forgetKeptIds(KIND)

/** The newest message of a room that this device could read, and the newest that it couldn't. */
interface Note {newest: string | null; locked: string | null; since: number}

/**
 * Since when nothing new came to a room. It's kept on the device: if the newest message is still the same after a restart, nothing came
 * in between either.
 */
export const createCalm = (userId: string) => {
  const key = `${KIND} ${userId}`
  const notes = new Map<string, Note>()
  try {
    for (const [roomId, note] of Object.entries(fieldsOf(JSON.parse(localStorage.getItem(key) ?? '{}')))) {
      const {newest, locked, since} = fieldsOf(note)
      const idOf = (value: unknown) => (typeof value === 'string' ? value : null)
      if (typeof since === 'number') notes.set(roomId, {newest: idOf(newest), locked: idOf(locked), since})
    }
  } catch (error) {
    console.warn('How long chats have been calm isn’t known', error)
  }
  const save = () => {
    try {
      if (notes.size) localStorage.setItem(key, JSON.stringify(Object.fromEntries(notes)))
      else localStorage.removeItem(key)
    } catch (error) {
      console.warn('How long chats have been calm isn’t noted', error)
    }
  }
  /** Null says nothing: after a restart the engine lists a room before it knows its newest message. */
  const note = (roomId: string, what: 'newest' | 'locked', id: string | null) => {
    const before = notes.get(roomId)
    if (before && before[what] === (id ?? before[what])) return
    notes.set(roomId, {newest: null, locked: null, ...before, [what]: id, since: Date.now()})
    save()
  }
  return {
    see: (roomId: string, newest: string | null) => note(roomId, 'newest', newest),
    look: (roomId: string, locked: string | null) => note(roomId, 'locked', locked),
    /** Now if nothing is known, or the clock was put back. */
    since: (roomId: string): number => Math.min(notes.get(roomId)?.since ?? Infinity, Date.now()),
    forget: (roomId: string) => { if (notes.delete(roomId)) save() },
  }
}

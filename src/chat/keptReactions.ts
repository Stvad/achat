import type {NewReaction} from './api'
import {fieldsOf} from './raw'

export interface KeptReaction extends NewReaction {
  /** The server's id of the reaction itself. */
  id: string
  roomId: string
  /** Its room was opened here since. */
  opened: boolean
}

/** Then the user. */
const KEY = 'achat.reactions '
/** The newest ones. */
const [MOST_WAITING, MOST_DONE] = [200, 300]

/** For signing out. */
export const forgetReactions = async (): Promise<void> => Object.keys(localStorage).filter(key => key.startsWith(KEY)).forEach(key => localStorage.removeItem(key))

const isKept = (value: unknown): value is KeptReaction => {
  const {id, roomId, eventId, threadId, key, by, at, opened} = fieldsOf(value)
  return [id, roomId, eventId, key, by].every(each => typeof each === 'string') && (threadId === null || typeof threadId === 'string') && typeof at === 'number' && typeof opened === 'boolean'
}

/** Reactions that nobody has seen on this device, for when achat is closed before that. No words of any message. */
export const createKeptReactions = (userId: string) => {
  const read = () => {
    try {
      const {since, waiting, done} = fieldsOf(JSON.parse(localStorage.getItem(KEY + userId) ?? 'null'))
      if (typeof since === 'number' && Array.isArray(waiting) && Array.isArray(done)) return {since, waiting: waiting.filter(isKept), done: done.filter(id => typeof id === 'string')}
    } catch { /* as if there were none */ }
    return {since: Date.now(), waiting: [], done: []}
  }
  const {since, ...before} = read()
  let done: readonly string[] = before.done
  const write = (waiting: readonly KeptReaction[]) => {
    try {
      localStorage.setItem(KEY + userId, JSON.stringify({since, waiting: waiting.slice(-MOST_WAITING), done}))
    } catch (error) {
      console.warn('New reactions aren’t kept', error)
    }
  }
  write(before.waiting)
  return {
    /** When this device began. All that's older counts as seen, or signing in would bring up old ones. */
    since,
    waiting: (): readonly KeptReaction[] => before.waiting,
    done: () => done,
    /** `over` are the ids of those that don't wait any more. Nothing brings back what signing out has deleted. */
    save: (waiting: readonly KeptReaction[], over: readonly string[]) => {
      done = [...done, ...over].slice(-MOST_DONE)
      if (localStorage.getItem(KEY + userId) !== null) write(waiting)
    },
  }
}

import type {NewReaction} from './api'
import {forgetKeptIds} from './keptIds'
import {fieldsOf} from './raw'

export interface KeptReaction extends Omit<NewReaction, 'isJustNow'> {
  /** The server's id of the reaction itself. */
  id: string
  roomId: string
  /** Its room was opened here since. */
  opened: boolean
}

const KIND = 'achat.reactions'
/** The newest ones. */
const [MOST_WAITING, MOST_DONE] = [200, 300]

/** For signing out. */
export const forgetReactions = forgetKeptIds(KIND)

const isKept = (value: unknown): value is KeptReaction => {
  const {id, roomId, eventId, threadId, key, by, at, opened} = fieldsOf(value)
  return [id, roomId, eventId, key, by].every(each => typeof each === 'string') && (threadId === null || typeof threadId === 'string') && typeof at === 'number' && typeof opened === 'boolean'
}

/** Reactions that nobody has seen on this device, for when achat is closed before that. No words of any message. */
export const createKeptReactions = (userId: string) => {
  const key = `${KIND} ${userId}`
  const read = (): {since: number; waiting: readonly KeptReaction[]; done: readonly string[]} => {
    try {
      const {since, waiting, done} = fieldsOf(JSON.parse(localStorage.getItem(key) ?? 'null'))
      if (typeof since === 'number' && Array.isArray(waiting) && Array.isArray(done)) return {since: Math.min(since, Date.now()), waiting: waiting.filter(isKept), done: done.filter(id => typeof id === 'string')}
    } catch { /* as if there were none */ }
    return {since: Date.now(), waiting: [], done: []}
  }
  const {since, ...before} = read()
  let {done} = before
  const write = (waiting: readonly KeptReaction[]) => {
    try {
      localStorage.setItem(key, JSON.stringify({since, waiting: waiting.slice(-MOST_WAITING), done}))
    } catch (error) {
      console.warn('New reactions aren’t kept', error)
    }
  }
  write(before.waiting)
  return {
    /** When this device began. All that's older counts as seen, or signing in would bring up old ones. Never later than now, for when its clock
   *  was ahead once. */
    since,
    /** From before. */
    ...before,
    /** `over` are the ids of those that don't wait any more. Nothing brings back what signing out has deleted. */
    save: (waiting: readonly KeptReaction[], over: readonly string[]) => {
      done = [...done, ...over].slice(-MOST_DONE)
      if (localStorage.getItem(key) !== null) write(waiting)
    },
  }
}

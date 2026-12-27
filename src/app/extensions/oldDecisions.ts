import {PREFIX} from './code'

// To be deleted once everybody's devices have started with this.

/** What was decided about a room's extension before that counted for all devices. */
interface OldDecision {
  roomId: string
  id: string
  eventId: string
  hash: string
  address: string | null
  stuck: boolean
}
const oldKeys = (userId: string) => Object.keys(localStorage).filter(key => key.startsWith(`${PREFIX}${userId} `))
const textOr = <Otherwise,>(value: unknown, otherwise: Otherwise) => (typeof value === 'string' ? value : otherwise)
export const oldDecisions = (userId: string): OldDecision[] => oldKeys(userId).flatMap(key => {
  try {
    const [roomId, ...id] = key.slice(PREFIX.length + userId.length + 1).split(' ')
    const {eventId, hash, address, stuck} = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>
    return typeof eventId === 'string' ? [{roomId, id: id.join(' '), eventId, hash: textOr(hash, ''), address: textOr(address, null), stuck: stuck === true}] : []
  } catch {
    return []
  }
})
export const forgetOldDecisions = (userId: string) => oldKeys(userId).forEach(key => localStorage.removeItem(key))
/** What the note about a running one (`watch.ts`) called it then. */
export const oldKeyOf = (userId: string, id: string) => `${PREFIX}${userId} ${id}`

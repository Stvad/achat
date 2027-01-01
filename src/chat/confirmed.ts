import type {ChatCore} from './core'
import {isOfState} from './ofState'

const ASK_AGAIN_MS = 60_000

/** Whether an event is a change of a room's state. Null until that's known, and then `changed` is called. */
export const createConfirmed = ({engine}: ChatCore, changed: (roomId: string) => void) => {
  const known = new Map<string, boolean>()
  const notBefore = new Map<string, number>()
  return (roomId: string, eventId: string, type: string): boolean | null => {
    if (!known.has(eventId) && performance.now() >= (notBefore.get(eventId) ?? 0)) {
      notBefore.set(eventId, Infinity)
      isOfState(engine, roomId, eventId, type).then(isIt => {
        known.set(eventId, isIt)
        changed(roomId)
      }, () => notBefore.set(eventId, performance.now() + ASK_AGAIN_MS))
    }
    return known.get(eventId) ?? null
  }
}

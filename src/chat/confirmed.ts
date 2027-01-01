import type {ChatCore} from './core'
import {isOfState} from './ofState'

const ASK_AGAIN_MS = 60_000

/** Whether an event is a change of a room's state. False until that's known. `changed` is called once it's true. */
export const createConfirmed = ({engine}: ChatCore, changed: (roomId: string) => void) => {
  const known = new Map<string, boolean>()
  const notBefore = new Map<string, number>()
  return (roomId: string, eventId: string, type: string): boolean => {
    if (!known.has(eventId) && performance.now() >= (notBefore.get(eventId) ?? 0)) {
      notBefore.set(eventId, Infinity)
      isOfState(engine, roomId, eventId, type).then(isIt => {
        known.set(eventId, isIt)
        if (isIt) changed(roomId)
      }, () => notBefore.set(eventId, performance.now() + ASK_AGAIN_MS))
    }
    return known.get(eventId) ?? false
  }
}

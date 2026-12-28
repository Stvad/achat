import type {ChatCore} from './core'
import {createJoining} from './joining'
import {createUnstarted} from './unstarted'

/** With only those parts of the engine that a test needs. `isUnstarted` is what the list of rooms asks. */
export const joiningIn = (core: object) => {
  const whole = {onDispose: () => {}, ...core} as unknown as ChatCore
  const unstarted = createUnstarted(whole, () => {})
  return {...createJoining(whole, unstarted), isUnstarted: unstarted.isUnstarted}
}

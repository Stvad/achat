import type {ChatCore} from './core'
import {createJoining} from './joining'
import {createUnstarted} from './unstarted'

/** With only those parts of the engine that a test needs. `isUnstarted` is what the list of rooms asks, until it's `changed`. */
export const joiningIn = (core: object, changed = () => {}) => {
  const whole = {onDispose: () => {}, listed: Promise.resolve(), ...core} as unknown as ChatCore
  const unstarted = createUnstarted(whole, changed)
  return {...createJoining(whole, unstarted), isUnstarted: unstarted.isUnstarted, opened: unstarted.opened}
}

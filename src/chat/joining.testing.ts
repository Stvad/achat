import type {ChatCore} from './core'
import {createJoining} from './joining'
import {createUnstarted} from './unstarted'

/** With only those parts of the engine that a test needs. `isUnstarted` is what the list of rooms asks, until it's `changed`. */
export const joiningIn = <Core extends {engine: object}>(core: Core, changed = () => {}, isOwnBridge: (server: string) => boolean = () => false) => {
  const whole = {onDispose: () => {}, listed: Promise.resolve(), ...core, engine: {onEvent: () => () => {}, ...core.engine}} as unknown as ChatCore
  const unstarted = createUnstarted(whole, changed)
  return {...createJoining(whole, unstarted, isOwnBridge), isUnstarted: unstarted.isUnstarted, opened: unstarted.opened}
}

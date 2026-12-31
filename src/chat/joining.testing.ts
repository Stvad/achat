import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {createJoining} from './joining'
import {createUnstarted} from './unstarted'

/** With only those parts of the engine that a test needs. `isUnstarted` is what the list of rooms asks, until it's `changed`.
 *  `joinedRooms` is what the server says, if it isn't the same as the list. */
export const joiningIn = <Core extends {engine: object}>(core: Core, changed = () => {}, {isOwnBridge = () => false, isLive = () => true, joinedRooms}: {
  isOwnBridge?: (server: string) => boolean
  isLive?: () => boolean
  joinedRooms?: () => Promise<readonly string[]>
} = {}) => {
  const whole = {onDispose: () => {}, listed: Promise.resolve(), ...core, engine: {onEvent: () => () => {}, ...core.engine}} as unknown as ChatCore
  const unstarted = createUnstarted(whole, joinedRooms ?? (async () => (whole.rooms() as RoomListItemView[]).filter(({state}) => state === 'joined').map(({room_id}) => room_id)), changed)
  return {...createJoining(whole, unstarted, {isOwnBridge, isLive}), isUnstarted: unstarted.isUnstarted, opened: unstarted.opened}
}

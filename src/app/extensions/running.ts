import type {ChatApi, RoomExtension} from '@/chat/api'
import type {FacetRuntime} from '@/facets/facet.js'
import {createOwn} from './own'
import {createRunner, type Load, type RunState} from './runner'
import {takeStuck} from './watch'

export {hasRunExtensions} from './runner'

export type ExtensionState =
  /** `new` and `changed` wait for the person's decision. With `safe` it would be on, but achat was started without
   *  extensions. The code of one that was turned on elsewhere can still be `missing` on this device. */
  | {kind: 'new' | 'changed' | 'off' | 'stuck' | 'safe' | 'missing'}
  | RunState

/** Adding this to achat's address starts it without any extension. */
const isSafeStart = () => new URLSearchParams(location.search).has('safe')

/**
 * Runs extensions, which nobody at achat has seen. What runs is the copy of what this person agreed to, never what
 * the server sends. One of a room starts when its room opens, so achat itself, the room list and other rooms do without.
 */
export const createExtensions = ({runtime, userId, safe = isSafeStart(), load}: {runtime: FacetRuntime; userId: string; safe?: boolean; load?: Load}) => {
  let disposed = false
  const runner = createRunner(runtime, load)
  const carriedBy = new Map<string, readonly RoomExtension[]>()
  /** Starts and stops what has to be, after a room or the person decided something. */
  const follow = (roomId: string) => { if (!disposed) own.ofRooms.run(roomId, carriedBy.get(roomId) ?? []) }
  const own = createOwn({userId, runner, safe, isOver: () => disposed, onChange: () => [...carriedBy.keys()].forEach(follow)})
  own.stop(takeStuck())
  const {state, hasRun, turnOn, turnOff, approved, isSwapped} = own.ofRooms

  return {
    safe,
    layers: runner.layers,
    subscribe: runner.subscribe,
    version: runner.version,
    /** The person's own, and what they decided about those of rooms. */
    own,
    /** Starts the person's own, and follows what they decide on other devices. Returns what ends that. */
    connect: (chat: Pick<ChatApi, 'ownExtensions' | 'roomExtensions' | 'subscribe'>) => own.connect(chat),
    /** Call when a room opens, and whenever what it carries changes. */
    follow: (roomId: string, carried: readonly RoomExtension[]) => {
      carriedBy.set(roomId, carried)
      follow(roomId)
    },
    state, hasRun, turnOn, turnOff, approved, isSwapped,
    dispose: () => {
      disposed = true
      runner.dispose()
    },
  }
}
export type Extensions = ReturnType<typeof createExtensions>

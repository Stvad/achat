import type {ChatApi, RoomExtension} from '@/chat/api'
import type {FacetRuntime} from '@/facets/facet.js'
import {createApprovals} from './approvals'
import {createOwn} from './own'
import {createRunner, type Load, type RunState} from './runner'
import {takeStuck} from './watch'

export {hasRunExtensions} from './runner'

export type ExtensionState =
  /** `new` and `changed` wait for the person's decision. With `safe` it would be on, but achat was started without
   *  extensions. The code of a person's own one can still be `missing` on this device. */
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
  const isOver = () => disposed
  const approvals = createApprovals(userId, isOver)
  const runner = createRunner(runtime, load)
  const own = createOwn({userId, runner, safe, isOver})
  for (const key of takeStuck()) {
    approvals.stop(key)
    own.stop(key)
  }

  const carriedBy = new Map<string, readonly RoomExtension[]>()
  /** Starts and stops what has to be, after the room or the person decided something. */
  const follow = (roomId: string) => {
    if (disposed) return
    runner.run(roomId, new Map(safe ? [] : (carriedBy.get(roomId) ?? []).flatMap(({id, eventId}) => {
      const decision = approvals.read(roomId, id)
      return decision?.address && decision.eventId === eventId ? [[approvals.keyOf(roomId, id), {address: decision.address, reach: {kind: 'room', rooms: [roomId]}}] as const] : []
    })))
  }

  return {
    safe,
    layers: runner.layers,
    subscribe: runner.subscribe,
    version: runner.version,
    /** The person's own. */
    own,
    /** Starts the person's own, and follows what they decide on other devices. Returns what ends that. */
    connect: (chat: Pick<ChatApi, 'ownExtensions' | 'subscribe'>) => own.connect(chat),
    /** Call when a room opens, and whenever what it carries changes. */
    follow: (roomId: string, carried: readonly RoomExtension[]) => {
      carriedBy.set(roomId, carried)
      follow(roomId)
    },
    state: (roomId: string, {id, eventId}: RoomExtension): ExtensionState => {
      const decision = approvals.read(roomId, id)
      if (!decision) return {kind: 'new'}
      if (decision.eventId !== eventId) return {kind: 'changed'}
      if (!decision.address) return {kind: decision.stuck ? 'stuck' : 'off'}
      return safe ? {kind: 'safe'} : runner.state(approvals.keyOf(roomId, id))
    },
    hasRun: (roomId: string, {id}: RoomExtension) => runner.hasRun(approvals.keyOf(roomId, id)),
    /** `source` is what the person was shown. */
    turnOn: async (roomId: string, extension: RoomExtension, source: string): Promise<void> => {
      await approvals.approve(roomId, extension, source)
      follow(roomId)
    },
    turnOff: (roomId: string, extension: RoomExtension) => {
      approvals.decline(roomId, extension)
      follow(roomId)
    },
    /** The code that this person approved, for as long as it's on. */
    approved: async (roomId: string, {id, eventId}: RoomExtension): Promise<string | null> => {
      const decision = approvals.read(roomId, id)
      return decision?.address && decision.eventId === eventId ? approvals.copy(decision.address) : null
    },
    isSwapped: approvals.isSwapped,
    dispose: () => {
      disposed = true
      runner.dispose()
    },
  }
}
export type Extensions = ReturnType<typeof createExtensions>

import type {RoomExtension} from '@/chat/api'
import type {FacetRuntime} from '@/facets/facet.js'
import {createApprovals} from './approvals'
import {createGuard} from './guard'
import {createLayers} from './layers'
import {bring, type Extension} from './offer'
import {createWatch, takeStuck} from './watch'

export type ExtensionState =
  /** `new` and `changed` wait for the person's decision. With `safe` it would be on, but achat was started without extensions. */
  | {kind: 'new' | 'changed' | 'off' | 'stuck' | 'safe' | 'starting' | 'slow'}
  /** `problems` are parts of it that have no effect. */
  | {kind: 'on'; problems: readonly string[]}
  /** `failed` couldn't be started. `broken` was running, until something it draws couldn't be drawn. */
  | {kind: 'failed' | 'broken'; why: string}

interface Run {
  roomId: string
  address: string
  state: ExtensionState
}

const SETTLED_MS = 3000

/** Those whose code this page has run. It stays in the page even when they're off. */
const ran = new Set<string>()
/** Nobody may sign in on a page where this is true. */
export const hasRunExtensions = () => ran.size > 0

/** Adding this to achat's address starts it without any extension. */
const isSafeStart = () => new URLSearchParams(location.search).has('safe')

/**
 * Runs the extensions of rooms, which nobody at achat has seen. What runs is the copy this person approved
 * on this device, never what the server sends. It starts when its room opens, so achat itself, the room
 * list and other rooms do without.
 *
 * It runs in the page and can reach what the page can. Only what it contributes is limited to its room.
 */
export const createExtensions = ({runtime, userId, safe = isSafeStart(), load = (address: string) => import(/* @vite-ignore */ address) as Promise<{default: Extension}>}: {
  runtime: FacetRuntime
  userId: string
  safe?: boolean
  load?: (address: string) => Promise<{default: Extension}>
}) => {
  let disposed = false
  const approvals = createApprovals(userId, () => disposed)
  const watch = createWatch()
  takeStuck().forEach(approvals.stop)
  const layers = createLayers(runtime)
  const listeners = new Set<() => void>()
  const runs = new Map<string, Run>()
  let version = 0
  const changed = () => {
    version++
    listeners.forEach(listener => listener())
  }

  /** Runs its code with a note of it, in case it never comes back. */
  const watched = (key: string) => <Answer>(act: () => Answer): Answer => {
    const cameBack = watch.begin(key)
    try {
      return act()
    } finally {
      cameBack()
    }
  }

  const start = async (key: string, run: Run) => {
    const isWanted = () => runs.get(key) === run
    const become = (state: ExtensionState) => {
      if (!isWanted()) return
      run.state = state
      changed()
    }
    /** For good, until achat starts again. Later, because React may be drawing. */
    const end = (state: ExtensionState) => queueMicrotask(() => {
      if (isWanted()) layers.drop(key)
      become(state)
    })
    let cameBack = () => {}
    try {
      cameBack = watch.begin(key)
      ran.add(key)
      const extension = (await load(run.address)).default
      if (!isWanted()) return
      cameBack()
      cameBack = watch.begin(key) // again, in case achat was put away meanwhile
      const problems: string[] = []
      const tell = (problem: string) => {
        if (problems.includes(problem)) return
        problems.push(problem)
        queueMicrotask(() => { if (run.state.kind === 'on') become({kind: 'on', problems: [...problems]}) }) // React may be drawing
      }
      const guard = createGuard({
        onlyIn: run.roomId, isOn: isWanted, watched: watched(key), tell,
        onSlow: () => end({kind: 'slow'}), onBroken: error => end({kind: 'broken', why: String(error)}),
      })
      layers.set(key, {kind: 'room', rooms: [run.roomId]}, bring(extension, 'room', guard, tell))
      become({kind: 'on', problems})
      // It can also hang in something it began here. If achat still answers after a while, it didn't.
      const settled = watch.begin(key, 'started')
      setTimeout(settled, SETTLED_MS)
    } catch (error) {
      console.warn('An extension couldn’t be started', error)
      become({kind: 'failed', why: String(error)})
    } finally {
      cameBack()
    }
  }

  const carriedBy = new Map<string, readonly RoomExtension[]>()
  /** Starts and stops what has to be, after the room or the person decided something. */
  const follow = (roomId: string) => {
    if (disposed) return
    const wanted = new Map(safe ? [] : (carriedBy.get(roomId) ?? []).flatMap(({id, eventId}) => {
      const decision = approvals.read(roomId, id)
      return decision?.address && decision.eventId === eventId ? [[approvals.keyOf(roomId, id), decision.address] as const] : []
    }))
    for (const [key, run] of runs) {
      if (run.roomId !== roomId || wanted.get(key) === run.address) continue
      runs.delete(key)
      layers.drop(key)
    }
    for (const [key, address] of wanted) {
      if (runs.has(key)) continue
      const run: Run = {roomId, address, state: {kind: 'starting'}}
      runs.set(key, run)
      void start(key, run)
    }
    changed()
  }

  return {
    safe,
    /** What's contributed to achat, by itself and by extensions. */
    layers,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => version,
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
      return safe ? {kind: 'safe'} : runs.get(approvals.keyOf(roomId, id))?.state ?? {kind: 'starting'}
    },
    /** Whether code of it, of any version, is still in this page. What it started can go on until achat is opened again. */
    hasRun: (roomId: string, {id}: RoomExtension) => ran.has(approvals.keyOf(roomId, id)),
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
      runs.clear() // so that what's loading doesn't start
      watch.dispose()
    },
  }
}
export type Extensions = ReturnType<typeof createExtensions>

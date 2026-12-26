import type {RoomExtension} from '@/chat/api'
import type {AppExtension, FacetRuntime} from '@/facets/facet.js'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {textLinksFacet, type TextLinks} from '../extensionPoints'
import {createApprovals} from './approvals'
import {createWatch, takeStuck} from './watch'

/** What an extension gets to contribute to. Each one more has to be read for its room (`useRoomFacet`), and guarded. */
const OFFERED = {textLinksFacet}
type Extension = (points: typeof OFFERED) => AppExtension

/** For one line of a message. Anything sensible takes far less. */
const SLOWEST_MS = 200
/** Once can be the computer's fault. */
const SLOW_TIMES = 2

export type ExtensionState =
  /** `new` and `changed` wait for the person's decision. With `safe` it would be on, but achat was started without extensions. */
  | {kind: 'new' | 'changed' | 'off' | 'stuck' | 'safe' | 'starting' | 'on' | 'slow'}
  | {kind: 'failed'; why: string}

interface Run {
  roomId: string
  address: string
  state: ExtensionState
}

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
  const listeners = new Set<() => void>()
  const runs = new Map<string, Run>()
  let version = 0
  const changed = () => {
    version++
    listeners.forEach(listener => listener())
  }

  const contribute = (key: string, roomId: string, links: readonly TextLinks[]) =>
    runtime.setRuntimeContributions(textLinksFacet, key, links, {workspaceId: roomId})

  /** Its answers, or none where it throws. One that takes too long isn't asked again. */
  const guarded = (key: string, links: TextLinks, tooSlow: () => void): TextLinks => {
    let slow = 0
    return {
      id: links.id,
      find: text => {
        if (slow >= SLOW_TIMES) return []
        const started = performance.now()
        try {
          watch.begin(key)
          return Array.from(links.find(text), ({start, end, href}) => ({start, end, href}))
        } catch (error) {
          console.warn('An extension couldn’t read a message', error)
          return []
        } finally {
          watch.end(key)
          if (performance.now() - started > SLOWEST_MS && ++slow === SLOW_TIMES) tooSlow()
        }
      },
    }
  }

  const start = async (key: string, run: Run) => {
    const isWanted = () => runs.get(key) === run
    const become = (state: ExtensionState) => {
      if (!isWanted()) return
      run.state = state
      changed()
    }
    try {
      watch.begin(key)
      ran.add(key)
      const extension = (await load(run.address)).default
      if (!isWanted()) return
      watch.begin(key) // again, in case achat was put away meanwhile
      const links = resolveAppRuntimeSync(extension(OFFERED), {overrides: new Map()}).read(textLinksFacet)
      if (!links.length) throw new Error('It adds nothing that achat knows.')
      contribute(key, run.roomId, links.map(each => guarded(key, each, () => queueMicrotask(() => { // React may be drawing
        if (isWanted()) contribute(key, run.roomId, [])
        become({kind: 'slow'})
      }))))
      become({kind: 'on'})
    } catch (error) {
      console.warn('An extension couldn’t be started', error)
      become({kind: 'failed', why: String(error)})
    } finally {
      watch.end(key)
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
      contribute(key, roomId, [])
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

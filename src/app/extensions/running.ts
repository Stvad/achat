import type {RoomExtension} from '@/chat/api'
import type {AppExtension, FacetRuntime} from '@/facets/facet.js'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {shortcutKeysFacet, shortcutsFacet, textLinksFacet, type Shortcut, type ShortcutKeys, type ShortcutPlace, type TextLinks} from '../extensionPoints'
import type {Keys} from '../shortcuts/keys'
import {createApprovals} from './approvals'
import {createWatch, takeStuck} from './watch'

/** What an extension gets to contribute to. Each one more has to be read for its room (`useRoomFacet`), and guarded. */
const OFFERED = {textLinksFacet, shortcutsFacet, shortcutKeysFacet}
type Extension = (points: typeof OFFERED) => AppExtension

/** What an extension contributes, as it says. */
interface Offer {
  links: readonly TextLinks[]
  shortcuts: readonly Shortcut[]
  keys: readonly ShortcutKeys[]
}
const NOTHING: Offer = {links: [], shortcuts: [], keys: []}

/** What a room's shortcut gets. Not the whole `chat`: that has every other conversation too. */
export interface RoomShortcutPlace extends Pick<ShortcutPlace, 'roomId' | 'threadId' | 'message' | 'writing' | 'write'> {
  /** Sends a message, in the thread if that's where the keys were pressed. */
  send(text: string): Promise<void>
}
/** A shortcut as an extension writes it. */
type RoomShortcut = Omit<Shortcut, 'applies' | 'run'> & {applies?(place: RoomShortcutPlace): boolean; run(place: RoomShortcutPlace): void | Promise<void>}
const placeFor = ({chat, roomId, threadId, message, writing, write}: ShortcutPlace, send = (body: string) => chat.sendText(roomId!, {body})): RoomShortcutPlace =>
  ({roomId, threadId, message, writing, write, send})

/** A copy, because the extension can change its own later. Null for what isn't keys. */
const keysIn = (keys: unknown): Keys[] | null => {
  const all: unknown[] = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? Array.from(keys as unknown[]) : [null]
  return all.every(each => typeof each === 'string') ? all : null
}
const PLACES: readonly unknown[] = [undefined, 'conversation', 'writing', 'message']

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

  const contribute = (key: string, roomId: string, {links, shortcuts, keys}: Offer) => {
    runtime.setRuntimeContributions(textLinksFacet, key, links, {workspaceId: roomId})
    runtime.setRuntimeContributions(shortcutsFacet, key, shortcuts, {workspaceId: roomId})
    runtime.setRuntimeContributions(shortcutKeysFacet, key, keys, {workspaceId: roomId})
  }

  /** Runs its code with a note of it, in case it never comes back. */
  const watched = <T>(key: string, act: () => T): T => {
    try {
      watch.begin(key)
      return act()
    } finally {
      watch.end(key)
    }
  }
  /** Its answers, or none where it throws. One that takes too long isn't asked again. */
  const guarded = (key: string, links: TextLinks, tooSlow: () => void): TextLinks => {
    let slow = 0
    return {
      id: links.id,
      find: text => {
        if (slow >= SLOW_TIMES) return []
        const started = performance.now()
        try {
          return watched(key, () => Array.from(links.find(text), ({start, end, href}) => ({start, end, href})))
        } catch (error) {
          console.warn('An extension couldn’t read a message', error)
          return []
        } finally {
          if (performance.now() - started > SLOWEST_MS && ++slow === SLOW_TIMES) tooSlow()
        }
      },
    }
  }

  /** Only what a shortcut is made of, and only what makes sense. */
  const guardedShortcut = (key: string, {id, label, keys, where, repeats, applies, run}: RoomShortcut, isOn: () => boolean): Shortcut[] => {
    const copy = keysIn(keys)
    if (typeof id !== 'string' || typeof label !== 'string' || !copy || typeof run !== 'function' || !PLACES.includes(where)) {
      console.warn('An extension’s shortcut isn’t complete', id)
      return []
    }
    return [{
      id, label, where: where ?? 'conversation', keys: copy, repeats: repeats === true,
      ...(typeof applies === 'function' && {applies: (place: ShortcutPlace) => watched(key, () => !!applies(placeFor(place)))}),
      run: async place => {
        /** Also where the extension doesn't wait for them. */
        const sent: Promise<void>[] = []
        const send = (body: string) => {
          if (typeof body !== 'string' || !body.trim() || !isOn()) return Promise.reject(new Error('There’s nothing to send, or the extension is off.'))
          const sending = place.chat.sendText(place.roomId!, {body})
          sent.push(sending)
          return sending
        }
        try {
          await watched(key, () => run(placeFor(place, send)))
        } catch (error) {
          console.warn('An extension’s shortcut didn’t work', error)
          await Promise.all(sent) // which is the better reason
          throw new Error('That shortcut comes from an extension of this conversation, and it didn’t work.', {cause: error})
        }
        await Promise.all(sent)
      },
    }]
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
      const offered = resolveAppRuntimeSync(extension(OFFERED), {overrides: new Map()})
      const shortcuts = (offered.read(shortcutsFacet) as readonly unknown[] as readonly RoomShortcut[]).flatMap(shortcut => guardedShortcut(key, shortcut, isWanted))
      const keys = offered.read(shortcutKeysFacet).flatMap(({id, keys: wanted}) => {
        const copy = keysIn(wanted)
        return typeof id === 'string' && copy ? [{id, keys: copy}] : []
      })
      const links = offered.read(textLinksFacet).map(each => guarded(key, each, () => queueMicrotask(() => { // React may be drawing
        if (isWanted()) contribute(key, run.roomId, NOTHING)
        become({kind: 'slow'})
      })))
      if (![links, shortcuts, keys].some(({length}) => length > 0)) throw new Error('It adds nothing that achat knows.')
      contribute(key, run.roomId, {links, shortcuts, keys})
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
      contribute(key, roomId, NOTHING)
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

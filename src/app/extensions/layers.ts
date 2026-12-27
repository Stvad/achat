import {combineFacetContributions, type Facet, type FacetContribution, type FacetRuntime} from '@/facets/facet.js'
import type {Fixed, OpenTo, Point} from '../extensionPoints'
import type {Guard} from './shapes'

/** Whose extension it is. */
export type Kind = Exclude<OpenTo, 'none'>
/** What comes later wins. */
const KINDS = ['room', 'person'] as const satisfies readonly Kind[]

type Item = {id: string} & Fixed & Record<string, unknown>
/** `tell` only where an extension brought it. */
type Contribution = FacetContribution<Item> & {tell?: Change['tell']}

/** Takes what's there under this id and gives what should be there instead, or null for nothing. */
export interface Change {
  point: Pick<Point, 'id' | 'check'>
  id: string
  how: (original: object) => unknown
  guard: Guard
  /** Says why it has no effect, for the person and the author. */
  tell: (problem: string) => void
}
/** What one extension brings, already checked. */
export interface Brought {
  contributions: readonly (FacetContribution<unknown> & {tell?: Change['tell']})[]
  changes: readonly Change[]
}
/** Whose it is, and where it counts. */
export interface Reach {
  kind: Kind
  /** Null for everywhere. */
  rooms: readonly string[] | null
}

const about = ({contributions, changes}: Brought) => new Set([...contributions.map(({facet}) => facet.id), ...changes.map(({point}) => point.id)])

/** Of two with the same id, the later one takes the place of the earlier, but never of one that's fixed. The place it asks
 *  for itself doesn't count, or it could go before what comes later. */
const add = (all: readonly Contribution[], one: Contribution): readonly Contribution[] => {
  const at = all.findIndex(({value}) => value.id === one.value.id)
  if (at < 0) return [...all, {...one, precedence: undefined}]
  if (all[at].value.fixed) {
    one.tell?.(`“${one.value.id}” can’t be replaced.`)
    return all
  }
  // Meant if it's achat's, but two extensions can have the same id by accident, such as when one is a copy.
  all[at].tell?.(`Another extension adds “${one.value.id}” too, and that one counts.`)
  return all.with(at, {...one, precedence: all[at].precedence})
}

/**
 * What achat itself contributes, then what a room's extensions do, then the person's own. Each can add to what's
 * before it, replace it and change it.
 */
export const createLayers = (base: FacetRuntime) => {
  /** By what brought it. */
  const layers = new Map<string, Reach & Brought>()
  const listeners = new Set<() => void>()
  /** What was read, by point and then by room. */
  const cache = new Map<string, Map<string | null, unknown>>()
  /** So that a change is made once, and what it gives stays the same: React would draw another component anew. */
  const made = new WeakMap<Change, WeakMap<object, object | null>>()

  const make = ({how, guard, point, tell}: Change, original: Item): Item | null => {
    try {
      const handed: Record<string, unknown> = guard.hand(original)
      const untouched = {...handed} // it may change what it's handed, too
      const wanted = guard.ask(() => how(handed), answer => answer, () => original) as Record<string, unknown> | null
      if (wanted === original) return original
      if (wanted === null) return null
      const checked = point.check({...wanted, id: original.id, fixed: original.fixed}, guard, original) as Item
      const same = Object.keys(checked).filter(part => part !== 'id' && wanted[part] === untouched[part])
      return {...checked, ...Object.fromEntries(same.map(part => [part, original[part]]))}
    } catch (error) {
      console.warn(`An extension couldn’t change “${original.id}”`, error)
      tell(`It couldn’t change “${original.id}”: ${(error as Error).message}`)
      return original
    }
  }
  const changed = (change: Change, original: Item) => {
    const results = made.get(change) ?? new WeakMap<object, object | null>()
    made.set(change, results)
    if (!results.has(original)) results.set(original, make(change, original))
    return results.get(original) as Item | null
  }
  const apply = (all: readonly Contribution[], change: Change) => {
    const at = all.findIndex(({value}) => value.id === change.id)
    if (at < 0 || all[at].value.fixed) {
      change.tell(at < 0 ? `There’s no “${change.id}” that it could change.` : `“${change.id}” can’t be changed.`)
      return all
    }
    const value = changed(change, all[at].value)
    return value ? all.with(at, {...all[at], value}) : all.toSpliced(at, 1)
  }

  const collect = (facetId: string, all: readonly Contribution[], roomId: string | null) => {
    // Not in the order they started, which is a matter of luck.
    const inOrder = [...layers].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, layer]) => layer)
    const here = inOrder.filter(({rooms}) => rooms === null || (roomId !== null && rooms.includes(roomId)))
    return KINDS.reduce((before, kind) => {
      const those = here.filter(layer => layer.kind === kind)
      // All that they add first, so that one can change what another adds.
      const added = those.flatMap(({contributions}) => contributions as readonly Contribution[]).filter(({facet}) => facet.id === facetId).reduce(add, before)
      return those.flatMap(({changes}) => changes).filter(({point}) => point.id === facetId).reduce(apply, added)
    }, all)
  }

  const change = (brought: readonly Brought[]) => {
    for (const each of brought) about(each).forEach(facetId => cache.delete(facetId))
    listeners.forEach(listener => listener())
  }

  return {
    /** With what's contributed for the room, or only what's there everywhere. */
    read: <Input, Output>(facet: Facet<Input, Output>, roomId: string | null = null): Output => {
      const byRoom = cache.get(facet.id) ?? new Map<string | null, unknown>()
      cache.set(facet.id, byRoom)
      if (!byRoom.has(roomId)) {
        const all = base.contributions(facet) as unknown as readonly Contribution[]
        byRoom.set(roomId, layers.size ? combineFacetContributions(facet, collect(facet.id, all, roomId), base.context) : base.read(facet))
      }
      return byRoom.get(roomId) as Output
    },
    /** Whether `key` brings something to this point. */
    brings: (key: string, point: {id: string}) => !!layers.get(key)?.contributions.some(({facet}) => facet.id === point.id),
    /** Replaces what `key` brought before. */
    set: (key: string, reach: Reach, brought: Brought) => {
      const before = layers.get(key)
      layers.set(key, {...brought, ...reach})
      change(before ? [before, brought] : [brought])
    },
    drop: (key: string) => {
      const before = layers.get(key)
      if (layers.delete(key)) change([before!])
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
export type Layers = ReturnType<typeof createLayers>

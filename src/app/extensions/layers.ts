import {combineFacetContributions, type Facet, type FacetContribution, type FacetRuntime} from '@/facets/facet.js'
import type {Fixed, Point} from '../extensionPoints'
import type {Guard} from './shapes'

type Item = {id: string} & Fixed & Record<string, unknown>
type Contribution = FacetContribution<Item>

/** Takes what's there under this id and gives what should be there instead, or null for nothing. */
export interface Change {
  point: Pick<Point, 'id' | 'check'>
  id: string
  how: (original: object) => unknown
  guard: Guard
}
/** What one extension brings, already checked. */
export interface Brought {
  contributions: readonly FacetContribution<unknown>[]
  changes: readonly Change[]
}
interface Layer extends Brought {
  /** Null for everywhere. */
  roomId: string | null
}

const about = ({contributions, changes}: Brought) => new Set([...contributions.map(({facet}) => facet.id), ...changes.map(({point}) => point.id)])

/** Of two with the same id, the later one takes the place of the earlier, but never of one that's fixed. */
const add = (all: readonly Contribution[], one: Contribution): readonly Contribution[] => {
  const at = all.findIndex(({value}) => value.id === one.value.id)
  if (at < 0) return [...all, one]
  if (all[at].value.fixed) {
    console.warn(`An extension can’t take the place of “${one.value.id}”`)
    return all
  }
  return all.with(at, {...one, precedence: one.precedence ?? all[at].precedence})
}

/**
 * What achat itself contributes, then what a room's extensions do, then the person's own. Each can add to what's
 * before it, replace it and change it.
 */
export const createLayers = (base: FacetRuntime) => {
  /** By what brought it. */
  const layers = new Map<string, Layer>()
  const listeners = new Set<() => void>()
  let version = 0
  /** What was read, by point and then by room. */
  const cache = new Map<string, Map<string | null, unknown>>()
  /** So that a change is made once, and what it gives stays the same: React would draw another component anew. */
  const made = new WeakMap<Change, WeakMap<object, object | null>>()

  const make = ({how, guard, point}: Change, original: Item): Item | null => {
    try {
      const handed = guard.hand(original)
      const wanted = guard.ask(() => how(handed), answer => answer, original) as Record<string, unknown> | null
      if (wanted === original) return original
      if (wanted === null) return null
      const checked = point.check({...wanted, id: original.id, fixed: undefined}, guard) as Item
      const same = Object.keys(checked).filter(part => wanted[part] === handed[part])
      return {...checked, ...Object.fromEntries(same.map(part => [part, original[part]])), id: original.id}
    } catch (error) {
      console.warn(`An extension couldn’t change “${original.id}”`, error)
      return original
    }
  }
  const changed = (change: Change, original: Item) => {
    const results = made.get(change) ?? new WeakMap<object, object | null>()
    made.set(change, results)
    if (!results.has(original)) results.set(original, make(change, original))
    return results.get(original) as Item | null
  }
  const apply = (all: readonly Contribution[], change: Change) => all.flatMap(contribution => {
    if (contribution.value.id !== change.id) return [contribution]
    if (contribution.value.fixed) {
      console.warn(`An extension can’t change “${change.id}”`)
      return [contribution]
    }
    const value = changed(change, contribution.value)
    return value ? [{...contribution, value}] : []
  })

  const collect = (facetId: string, all: readonly Contribution[], roomId: string | null) => {
    // Not in the order they started, which is a matter of luck.
    const inOrder = [...layers].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, layer]) => layer)
    const theirs = inOrder.filter(layer => layer.roomId === roomId && roomId !== null)
    const yours = inOrder.filter(layer => layer.roomId === null)
    return [...theirs, ...yours].reduce((before, {contributions, changes}) => {
      const added = (contributions as readonly Contribution[]).filter(({facet}) => facet.id === facetId).reduce(add, before)
      return changes.filter(({point}) => point.id === facetId).reduce(apply, added)
    }, all)
  }

  const change = (brought: readonly Brought[]) => {
    for (const each of brought) about(each).forEach(facetId => cache.delete(facetId))
    version++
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
    /** Replaces what `key` brought before. */
    set: (key: string, roomId: string | null, brought: Brought) => {
      const before = layers.get(key)
      layers.set(key, {...brought, roomId})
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
    version: () => version,
  }
}
export type Layers = ReturnType<typeof createLayers>

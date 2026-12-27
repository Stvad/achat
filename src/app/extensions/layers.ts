import {combineFacetContributions, type Facet, type FacetContribution, type FacetRuntime} from '@/facets/facet.js'
import {ALL, keyOf, openToOf, wishesFacet, type Fixed, type OpenTo, type Point, type Which, type Wish} from '../extensionPoints'
import type {Guard} from './shapes'

/** Whose extension it is. */
export type Kind = Exclude<OpenTo, 'none'>
/** What comes later wins. */
const KINDS = ['room', 'person'] as const satisfies readonly Kind[]

type Item = {id: string} & Fixed & Record<string, unknown>
/** `tell` only where an extension brought it. */
type Contribution = FacetContribution<Item> & {tell?: Change['tell']}

export const isFor = (openTo: OpenTo, kind: Kind) => openTo === 'room' || openTo === kind

/** Takes what's there and gives what should be there instead, or null for nothing. */
export interface Change extends Wish {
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

const pointsOf = ({contributions, changes}: Brought) => new Set([...contributions.map(({facet}) => facet.id), ...changes.map(({point}) => point.id)])

const pointOf = ({facet}: Contribution) => facet as unknown as Point
/** An extension of this kind may replace, change and switch off what's there. */
const mayTouch = (point: Change['point'], kind: Kind, there: Item) => !there.fixed && isFor(openToOf(point, there), kind)
const isMeant = (which: Which, {id, about}: Item) => (typeof which === 'string' ? which === ALL || which === id : which.about === about)
const nameOf = (which: Which) => (typeof which === 'string' ? which : `about: ${which.about}`)

/** Of two with the same id about the same, the later one takes the place of the earlier, but never of one that's fixed,
 *  or not for such an extension. The place it asks for itself doesn't count, or it could go before what comes later. */
const add = (kind: Kind) => (all: readonly Contribution[], one: Contribution): readonly Contribution[] => {
  const at = all.findIndex(({value}) => keyOf(value) === keyOf(one.value))
  if (at < 0) return [...all, {...one, precedence: undefined}]
  if (!mayTouch(pointOf(one), kind, all[at].value)) {
    one.tell?.(`“${one.value.id}” can’t be replaced.`)
    return all
  }
  // Meant if it's achat's, but two extensions can have the same id by accident, such as when one is a copy.
  all[at].tell?.(`Another extension adds “${one.value.id}” too, and that one counts.`)
  return all.with(at, {...one, precedence: all[at].precedence})
}

/**
 * What achat itself contributes, with what its features change of each other's, then what a room's extensions do, then the
 * person's own. Each can add to what's before it, replace it and change it: it gets what the one before made of it.
 */
export const createLayers = (base: FacetRuntime) => {
  /** By what brought it. */
  const layers = new Map<string, Reach & Brought>()
  const listeners = new Set<() => void>()
  /** What was read, by point and then by room. */
  const cache = new Map<string, Map<string | null, unknown>>()
  /** So that a change is made once, and what it gives stays the same: React would draw another component anew. */
  const made = new WeakMap<Wish, WeakMap<object, object | null>>()
  const ownWishes = base.read(wishesFacet)
  /** What a room's extension added or changed, whatever was made of it after that. */
  const ofRooms = new WeakSet<object>()
  /** What a person's own extension added, and the keys of all of theirs that had a hand in it. */
  const ofPerson = new WeakMap<object, readonly string[]>()

  const make = ({how, guard, point, tell}: Change, original: Item): Item | null => {
    const say = (error: unknown) => tell(`It couldn’t change “${original.id}”: ${(error as Error | null)?.message ?? String(error)}`)
    const ask = (handed: object) => {
      try {
        return how(handed)
      } catch (error) {
        say(error)
        throw error
      }
    }
    try {
      const copy: Record<string, unknown> = guard.hand(original)
      const handed = point.toHand?.(copy) ?? copy
      const untouched = {...handed} // it may change what it's handed, too
      const wanted = guard.ask(() => ask(handed), answer => answer, () => original) as Record<string, unknown> | null
      if (wanted === original) return original
      if (wanted === null) return null
      const checked = point.check({...wanted, id: original.id, fixed: original.fixed}, guard, original) as Item
      if (original.about !== checked.about) throw new Error('it can’t become something else')
      const same = Object.keys(checked).filter(part => part !== 'id' && wanted[part] === untouched[part])
      return {...checked, ...Object.fromEntries(same.map(part => [part, original[part]]))}
    } catch (error) {
      console.warn(`An extension couldn’t change “${original.id}”`, error)
      say(error)
      return original
    }
  }
  /** achat's own code needs no guard, and may change what's fixed, too. */
  const makeOwn = ({how}: Wish, original: Item): Item | null => {
    const wanted = how(original) as Item | null
    return wanted && {...wanted, id: original.id, fixed: original.fixed}
  }
  const once = <One extends Wish>(change: One, original: Item, makeIt: (change: One, original: Item) => Item | null) => {
    const results = made.get(change) ?? new WeakMap<object, object | null>()
    made.set(change, results)
    if (!results.has(original)) results.set(original, makeIt(change, original))
    return results.get(original) as Item | null
  }
  /** Changes those that it's meant for and may have, and leaves out what becomes nothing. */
  const apply = <One extends Wish>(all: readonly Contribution[], change: One, may: (item: Item) => boolean, makeIt: (change: One, original: Item) => Item | null) =>
    all.flatMap(one => {
      if (!isMeant(change.which, one.value) || !may(one.value)) return [one]
      const value = once(change, one.value, makeIt)
      return value ? [value === one.value ? one : {...one, value}] : []
    })
  const applyTheirs = (kind: Kind) => (all: readonly Contribution[], [change, key]: readonly [Change, string]) => {
    const {which, point, tell} = change
    const may = (item: Item) => mayTouch(point, kind, item)
    const meant = all.filter(({value}) => isMeant(which, value))
    // One that's for many doesn't mean those it can't have.
    if (!meant.some(({value}) => may(value))) tell(meant.length ? `“${nameOf(which)}” can’t be changed.` : `There’s no “${nameOf(which)}” that it could change.`)
    return apply(all, change, may, (it, original) => {
      const result = make(it, original)
      if (result && (kind === 'room' ? result !== original : ofRooms.has(original))) ofRooms.add(result)
      const hands = ofPerson.get(original)
      if (result && result !== original && hands) ofPerson.set(result, [...hands, key])
      return result
    })
  }

  const collect = (facetId: string, all: readonly Contribution[], roomId: string | null) => {
    // Not in the order they started, which is a matter of luck.
    const inOrder = [...layers].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, layer]) => ({...layer, key}))
    const here = inOrder.filter(({rooms}) => rooms === null || (roomId !== null && rooms.includes(roomId)))
    return KINDS.reduce((before, kind) => {
      const those = here.filter(layer => layer.kind === kind)
      // All that they add first, so that one can change what another adds.
      const added = those.flatMap(({contributions, key}) => {
        const own = (contributions as readonly Contribution[]).filter(({facet}) => facet.id === facetId)
        own.forEach(({value}) => (kind === 'room' ? ofRooms.add(value) : ofPerson.set(value, [key])))
        return own
      })
      return those.flatMap(({changes, key}) => changes.map(change => [change, key] as const)).filter(([{point}]) => point.id === facetId).reduce(applyTheirs(kind), added.reduce(add(kind), before))
    }, ownWishes.filter(({point}) => point.id === facetId).reduce((before, wish) => apply(before, wish, () => true, makeOwn), all))
  }

  const change = (brought: readonly Brought[]) => {
    for (const each of brought) pointsOf(each).forEach(facetId => cache.delete(facetId))
    listeners.forEach(listener => listener())
  }

  return {
    /** With what's contributed for the room, or only what's there everywhere. */
    read: <Input, Output>(facet: Facet<Input, Output>, roomId: string | null = null): Output => {
      const byRoom = cache.get(facet.id) ?? new Map<string | null, unknown>()
      cache.set(facet.id, byRoom)
      if (!byRoom.has(roomId)) {
        const all = base.contributions(facet) as unknown as readonly Contribution[]
        byRoom.set(roomId, combineFacetContributions(facet, collect(facet.id, all, roomId), base.context))
      }
      return byRoom.get(roomId) as Output
    },
    /** Whether `key` brings something to this point, or changes what's there. */
    brings: (key: string, point: {id: string}) => layers.has(key) && pointsOf(layers.get(key)!).has(point.id),
    /** Whether an extension of a room has a hand in this. A person's own is theirs, also if it's only for that room. */
    isOfRoom: (item: object) => ofRooms.has(item),
    /** Whether they added it, rather than changed something of achat's. */
    isOfPerson: (item: object) => ofPerson.has(item),
    /** The keys of the person's own extensions that added and changed it, if they added it. */
    broughtBy: (item: object): readonly string[] => ofPerson.get(item) ?? [],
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

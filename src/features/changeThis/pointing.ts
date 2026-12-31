/** Something somebody wants different, by achat's own names for it (`request.ts`). */
export interface Picked {
  place: string
  page: string
}
/** An extension of a conversation that somebody wants different. */
export interface Suggested {
  roomId: string
  id: string
  name: string
  source: string
}
/** `ready`: the person goes to what they want to change, and achat works as always. `pointing`: the next tap says what it is, and `there`
 *  is the same after they went somewhere for it. Once something is picked, they're asked about it. `refused`: they're told why they can't ask. */
export type Pointing = 'off' | 'ready' | 'pointing' | 'there' | 'refused' | Picked | Suggested
export const isPointing = (now: Pointing) => now === 'pointing' || now === 'there'
export const isLooking = (now: Pointing) => now === 'ready' || isPointing(now)
/** Not while they say what should be different, or are told why they can't. */
export const canBegin = (now: Pointing) => now === 'off' || isLooking(now)

let now: Pointing = 'off'
let take: ((element: Element) => void) | null = null
const listeners = new Set<() => void>()
export const pointing = {
  read: () => now,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  set: (next: Pointing) => {
    now = next
    listeners.forEach(listener => listener())
  },
  /** `name` finds the names of what was picked. It's there while somebody is signed in. */
  pickWith: (name: (element: Element) => Picked) => {
    take = element => pointing.set(name(element))
    return () => { take = null }
  },
  /** As if they had pointed at it. */
  pick: (element: Element) => take?.(element),
}

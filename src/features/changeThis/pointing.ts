/** Something somebody wants different, by achat's own names for it (`request.ts`). */
export interface Picked {
  place: string
  page: string
}
/** `ready`: the person goes to what they want to change, and achat works as always. `pointing`: the next tap says what it is. Once
 *  something is picked, they're asked about it. */
export type Pointing = 'off' | 'ready' | 'pointing' | Picked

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
    const mine = (element: Element) => pointing.set(name(element))
    take = mine
    return () => { if (take === mine) take = null }
  },
  /** As if they had pointed at it. */
  pick: (element: Element) => take?.(element),
}

/** `ready`: the person goes to what they want to change, and achat works as always. `pointing`: the next tap says what it is. */
export type Pointing = 'off' | 'ready' | 'pointing'

let now: Pointing = 'off'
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
}

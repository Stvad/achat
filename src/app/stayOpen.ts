/** What a person made or picked, and what to call it on the screen. */
export interface Unsent {
  name: string
  file: File
}
/** Null if nothing would be lost after all, for example because it has got onto the device meanwhile. */
export type HandOver = () => Promise<Unsent | null>
interface Held {
  unsent: boolean
  handOver?: HandOver
}

/** What people are in the middle of, such as recording. */
let holding: readonly Held[] = []
const listeners = new Set<() => void>()
const change = (next: readonly Held[]) => {
  holding = next
  listeners.forEach(listener => listener())
}

/** Returns what ends it. `unsent` when something a person made is only in this page: signing out says so first. `handOver`
 *  gives it to save when achat can't go on, because the server has signed this device out for example. */
export const stayOpen = ({unsent = false, handOver}: Partial<Held> = {}): (() => void) => {
  const own = {unsent, handOver}
  change([...holding, own])
  return () => { if (holding.includes(own)) change(holding.filter(one => one !== own)) }
}
export const mayInterrupt = (): boolean => holding.length === 0
export const hasUnsentHere = (): boolean => holding.some(({unsent}) => unsent)
/** Once somebody has signed in, or this device is erased. Whoever held these is gone, and can't end them. */
export const forgetUnsentHere = (): void => { if (hasUnsentHere()) change(holding.filter(({unsent}) => !unsent)) }

let read: {from: typeof holding; found: readonly HandOver[]} = {from: holding, found: []}
/** The same object until it changes. */
export const unsentHere = {
  now: (): readonly HandOver[] => {
    if (read.from !== holding) read = {from: holding, found: holding.flatMap(({handOver}) => handOver ?? [])}
    return read.found
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
}

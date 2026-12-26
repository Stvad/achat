/** What people are in the middle of, such as recording. */
const holding = new Set<{unsent: boolean}>()

/** Returns what ends it. `unsent` when something a person made is only in this page: signing out says so first. */
export const stayOpen = ({unsent = false} = {}): (() => void) => {
  const own = {unsent}
  holding.add(own)
  return () => void holding.delete(own)
}
export const mayInterrupt = (): boolean => holding.size === 0
export const hasUnsentHere = (): boolean => [...holding].some(({unsent}) => unsent)
/** Once nobody is signed in. Whoever held these is gone, and can't end them. */
export const forgetUnsentHere = (): void => holding.forEach(own => own.unsent && holding.delete(own))

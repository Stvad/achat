/** What people are in the middle of, such as recording. */
const holding = new Set<object>()

/** Returns what ends it. */
export const stayOpen = (): (() => void) => {
  const own = {}
  holding.add(own)
  return () => void holding.delete(own)
}
export const mayInterrupt = (): boolean => holding.size === 0

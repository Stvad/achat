/** Structural equality for the plain data the chat API returns. */
const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Returns the previous objects wherever nothing changed, so memoised rows can skip rendering.
 *  The chat rebuilds everything after each sync, but usually only one row differs. */
export const createReuser = <T extends {id: string}>() => {
  let previous: readonly T[] = []
  return (next: readonly T[]): readonly T[] => {
    const known = new Map(previous.map(item => [item.id, item]))
    const merged = next.map(item => {
      const old = known.get(item.id)
      return old && same(old, item) ? old : item
    })
    if (merged.length !== previous.length || merged.some((item, i) => item !== previous[i])) previous = merged
    return previous
  }
}

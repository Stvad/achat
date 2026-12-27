interface Placed {
  id: string
  before?: string
  after?: string
}

/** As they came, but one that says so stands right before or after another, together with those that go by it. */
export const inOrder = <Item extends Placed>(items: readonly Item[]): readonly Item[] => {
  const isThere = (id: string | undefined) => items.some(item => item.id === id)
  const placeOf = ({before, after}: Item) => (isThere(before) ? {before} : isThere(after) ? {after} : null)
  const placed = new Set<Item>()
  const withOthers = (item: Item): Item[] => {
    if (placed.has(item)) return []
    placed.add(item)
    const beside = (side: 'before' | 'after') => items.filter(other => (placeOf(other) as Placed | null)?.[side] === item.id).flatMap(withOthers)
    return [...beside('before'), item, ...beside('after')]
  }
  // Those that only go by each other come last, rather than not at all.
  return [...items.filter(item => !placeOf(item)), ...items].flatMap(withOthers)
}

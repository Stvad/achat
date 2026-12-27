interface Placed {
  id: string
  before?: string
  after?: string
}

/** As they came, but one that says so stands right before or after another, together with those that go by it. Of several that go
 *  by the same, the one that came last is the nearest, so that an extension gets the place it asks for. */
export const inOrder = <Item extends Placed>(items: readonly Item[]): readonly Item[] => {
  const ids = new Set(items.map(({id}) => id))
  const isThere = (id: string | undefined) => id !== undefined && ids.has(id)
  const placed = new Set<Item>()
  const withOthers = (item: Item): Item[] => {
    if (placed.has(item)) return []
    placed.add(item)
    const before = items.filter(other => other.before === item.id)
    const after = items.filter(other => other.after === item.id && !isThere(other.before))
    return [...before.flatMap(withOthers), item, ...after.toReversed().flatMap(withOthers)]
  }
  // Those that only go by each other come last, rather than not at all.
  return [...items.filter(({before, after}) => !isThere(before) && !isThere(after)), ...items].flatMap(withOthers)
}

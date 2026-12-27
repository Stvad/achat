import {useState} from 'react'

/** In the order they came here, so that a new or changed one doesn't push another's buttons under a finger. */
export const useOrder = <Item extends {id: string}>(items: readonly Item[]): readonly Item[] => {
  const [order] = useState(() => new Set<string>())
  items.forEach(({id}) => order.add(id))
  return [...order].flatMap(id => items.find(item => item.id === id) ?? [])
}

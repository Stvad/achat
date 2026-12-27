import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {inOrder} from './inOrder'

// An extension can ask for any place, next to what isn't there, or in a circle with others.

interface Item {
  id: string
  before: string | undefined
  after: string | undefined
}
const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
const place = fc.option(fc.constantFrom(...IDS, 'gone'), {nil: undefined, freq: 2})
const items = fc.shuffledSubarray(IDS, {minLength: 1}).chain(ids => fc.tuple(...ids.map(id => fc.record({id: fc.constant(id), before: place, after: place}))))

fuzz('puts each where it asks to be, and loses none', 500, fc.property(items, all => {
  const found = inOrder<Item>(all)
  expect(found.toSorted((a, b) => all.indexOf(a) - all.indexOf(b))).toEqual(all)

  const of = (id: string | undefined) => all.find(item => item.id === id)
  const nextTo = (item: Item) => of(item.before) ?? of(item.after)
  /** What it goes by, what that goes by, and so on. Null if that leads in a circle, where no order is right. */
  const chainOf = (item: Item): Item[] | null => {
    const chain: Item[] = []
    for (let next = nextTo(item); next; next = nextTo(next)) {
      if (next === item || chain.includes(next)) return null
      chain.push(next)
    }
    return chain
  }
  const placed = all.filter(item => chainOf(item) !== null)
  for (const item of placed) {
    const [target, at] = [nextTo(item), found.indexOf(item)]
    if (!target) continue
    const there = found.indexOf(target)
    expect(at < there, `${item.id} and ${target.id}`).toBe(target === of(item.before))
    // Only what goes by the same one, or by what does, can be in between.
    for (const other of found.slice(Math.min(at, there) + 1, Math.max(at, there))) expect(chainOf(other)).toContain(target)
  }
  const free = placed.filter(item => !nextTo(item))
  expect(found.filter(item => free.includes(item)), 'the others as they came').toEqual(free)
  for (const [side, step] of [['before', -1], ['after', 1]] as const) {
    const last = placed.findLast(item => nextTo(item) && nextTo(item) === of(item[side]) && (side === 'before' || !of(item.before)))
    if (last && !placed.some(other => nextTo(other) === last)) expect(found[found.indexOf(nextTo(last)!) + step], `the last one is the nearest ${side}`).toBe(last)
  }
}))

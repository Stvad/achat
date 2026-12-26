import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {AT_FIRST, beginningOf, type Wish} from './drawnPart'

const step = fc.oneof(
  fc.record({act: fc.constantFrom('older' as const, 'newer' as const), count: fc.nat(150)}),
  fc.record({act: fc.constantFrom('delete' as const, 'goBack' as const, 'more' as const), at: fc.nat(400)}),
)

fuzz('never takes away a message that was drawn, and has the newest and those asked for', 200, fc.property(fc.array(step, {maxLength: 25}), steps => {
  let [oldest, newest] = [1000, 1000]
  const deleted = new Set<number>()
  let drawn: {id: string; eventId: string}[] = []
  let wish: Wish | null = null
  const all = () => Array.from({length: newest - oldest}, (_, i) => oldest + i).filter(n => !deleted.has(n)).map(n => ({id: `${n}`, eventId: `$${n}`}))
  for (const now of steps) {
    const before = all()
    const message = 'at' in now && before.length ? before[now.at % before.length] : null
    if (now.act === 'older') oldest -= now.count
    else if (now.act === 'newer') newest += now.count
    else if (now.act === 'delete' && message) deleted.add(Number(message.id))
    else if (now.act === 'goBack' && message) wish = {id: now.at % 2 ? message.id : message.eventId, before: 5}
    else if (now.act === 'more' && drawn.length) wish = {id: drawn[0].id, before: 60}
    const list = all()
    const part = list.slice(beginningOf(list, drawn, wish))
    const ids = new Set(part.map(({id}) => id))
    expect(drawn.filter(({id}) => !deleted.has(Number(id)) && !ids.has(id))).toEqual([])
    expect(part.length).toBeGreaterThanOrEqual(Math.min(list.length, AT_FIRST))
    if (now.act === 'goBack' && message) expect(ids.has(message.id)).toBe(true)
    if (now.act === 'older' && !wish) expect(part.length).toBeLessThanOrEqual(Math.max(drawn.length, AT_FIRST))
    drawn = part
  }
}))

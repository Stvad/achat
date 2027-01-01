import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {compare, nearChanges, type Part} from './compare'

const text = (parts: readonly Part[], without: Part['kind']) => parts.filter(({kind}) => kind !== without).flatMap(part => part.lines).join('\n')
const code = fc.array(fc.constantFrom('', ' ', 'a', 'b', '}', 'a\u2028b', '\u200b', '// 3 lines that stay', ...Array.from({length: 12}, (_, i) => `only once ${i}`)), {maxLength: 14}).map(all => all.join('\n'))
/** With so few pairs at once it's cut into pieces, as large code is. */
const atOnce = fc.constantFrom(undefined, 0, 1, 6)
fuzz('hides nothing: both versions can be put together from what it says', 600, fc.property(code, code, atOnce, (before, now, most) => {
  const parts = compare(before, now, most)
  if (!parts) return
  expect([text(parts, 'new'), text(parts, 'gone')]).toEqual([before, now])
  // And what's left out is only what stays, all of it counted.
  const shown = nearChanges(parts)
  const shownLines = shown.flatMap(part => (Array.isArray(part) ? part as readonly Part[] : []))
  const changesOf = (all: readonly Part[]) => all.filter(({kind}) => kind !== 'same')
  expect(changesOf(shownLines)).toEqual(changesOf(parts))
  const count = (all: readonly Part[]) => all.reduce((sum, part) => sum + part.lines.length, 0)
  expect(count(shownLines) + shown.reduce((sum, part) => sum + ('leftOut' in part ? part.leftOut : 0), 0)).toBe(count(parts))
}))

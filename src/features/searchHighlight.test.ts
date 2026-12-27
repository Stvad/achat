import {expect, it} from 'vitest'
import {markMatches} from './searchHighlight'

const show = (body: string, words: string[]) => markMatches(body, words).map(({text, matches}) => (matches ? `[${text}]` : text)).join('')

it('marks what matched, as it was written', () => {
  expect(show('The Lake and the lakeside', ['lake', 'lakeside'])).toBe('The [Lake] and the [lakeside]')
  expect(show('costs $5 (or so)', ['$5', 'so'])).toBe('costs [$5] (or [so])')
  expect(show('The party started with art', ['art'])).toBe('The party started with [art]')
  expect(show('山の湖水', ['湖', '湖水'])).toBe('山の[湖水]')
  expect(show('no words given', [])).toBe('no words given')
})

it('starts near the first match in a long message', () => {
  const long = `${'word '.repeat(40)}the lake is cold`
  expect(show(long, ['lake'])).toMatch(/^…word .*\[lake\] is cold$/)
  expect(show(long, ['lake']).length).toBeLessThan(60)
})

it('does so without spaces too, and never cuts a character in half', () => {
  expect(show(`${'船'.repeat(480)}湖很冷`, ['湖'])).toMatch(/^…船{20}\[湖\]很冷$/)
  for (const between of ['', '-']) expect(show(`${'🏔'.repeat(100)}${between}lake`, ['lake'])).toMatch(/^…🏔+-?\[lake\]$/u)
})

it('doesn’t spend itself on what nobody sees of a very long message', () => {
  expect(markMatches('lake '.repeat(10_000), ['lake']).length).toBeLessThan(200)
  expect(show(`lake${'🏔'.repeat(1000)}`, []).at(-1)).not.toMatch(/[\uD800-\uDBFF]$/)
  expect(show(`l${'🏔'.repeat(1000)}`, ['z'])).toMatch(/🏔$/u)
})

it('doesn’t cut a character in half at the end, with nothing to mark either', () => {
  const body = `${'a'.repeat(399)}👍 and more`
  for (const words of [[], ['a']]) expect(markMatches(body, words).map(({text}) => text).join('')).toBe('a'.repeat(399))
})

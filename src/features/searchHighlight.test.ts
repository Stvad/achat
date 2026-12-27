import {expect, it, vi} from 'vitest'
import {markMatches} from './searchHighlight'

const show = (body: string, words: string[]) => markMatches(body, words).map(({text, matches}) => (matches ? `[${text}]` : text)).join('')

it('marks what matched, as it was written', () => {
  expect(show('The Lake and the lakeside', ['lake', 'lakeside'])).toBe('The [Lake] and the [lakeside]')
  expect(show('costs $5 (or so)', ['$5', 'so'])).toBe('costs [$5] (or [so])')
  expect(show('A party starts with art', ['art'])).toBe('A party starts with [art]')
  expect(show('山の湖水', ['湖', '湖水'])).toBe('山の[湖水]')
  expect(show('no words given', [])).toBe('no words given')
})

it('starts near the first match in a long message', () => {
  const long = `${'word '.repeat(40)}the lake is cold`
  expect(show(long, ['lake'])).toMatch(/^…word .*\[lake\] is cold$/)
  expect(show(long, ['lake']).length).toBeLessThan(60)
})

it('has what was found near the start, whatever stands before it, so that two short lines show it', () => {
  for (const before of [5, 20, 21, 35, 90]) for (const filler of ['a b c d e f ', 'something ', 'x']) {
    const shown = show(`${filler.repeat(90).slice(0, before)} lake`, ['lake'])
    expect(shown.indexOf('[lake]'), shown).toBeLessThanOrEqual(21)
  }
  expect(show(`${'x'.repeat(90)} lake`, ['lake']), 'part of what stands before it says more than nothing').toMatch(/^…x+ \[lake\]$/)
})

it('shows where most of the words are, and rather a long one than a short one', () => {
  expect(show(`The path is wet, and the last part is steep. ${'Good shoes help. '.repeat(3)}Take the canoe`, ['the', 'canoe'])).toMatch(/^….*Take \[the\] \[canoe\]$/)
  expect(show(`the ${'word '.repeat(40)}canoe`, ['the', 'canoe'])).toMatch(/^….*\[canoe\]$/)
  expect(show(`canoe ${'word '.repeat(40)}the canoe`, ['canoe'])).toMatch(/^\[canoe\] word/)
})

it('does so without spaces too, and never cuts a character in half', () => {
  expect(show(`${'船'.repeat(480)}湖很冷`, ['湖'])).toMatch(/^…船{7}\[湖\]很冷$/)
  for (const between of ['', '-']) expect(show(`${'🏔'.repeat(100)}${between}lake`, ['lake'])).toMatch(/^…🏔+-?\[lake\]$/u)
})

it('doesn’t spend itself on what nobody sees of a very long message', () => {
  expect(markMatches('lake '.repeat(10_000), ['lake']).length).toBeLessThan(200)
  const measured = vi.spyOn(Set.prototype, 'add')
  markMatches('a '.repeat(30_000), ['a'])
  expect(measured.mock.calls.length, 'the work grows with the matches, and a sender can write any number').toBeLessThan(10_000)
  measured.mockRestore()
  expect(show(`lake${'🏔'.repeat(1000)}`, []).at(-1)).not.toMatch(/[\uD800-\uDBFF]$/)
  expect(show(`l${'🏔'.repeat(1000)}`, ['z'])).toMatch(/🏔$/u)
})

it('doesn’t cut a character in half at the end, with nothing to mark either', () => {
  const body = `${'a'.repeat(399)}👍 and more`
  for (const words of [[], ['a']]) expect(markMatches(body, words).map(({text}) => text).join('')).toBe('a'.repeat(399))
})

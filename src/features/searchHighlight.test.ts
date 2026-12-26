import {expect, it} from 'vitest'
import {markMatches} from './searchHighlight'

const show = (body: string, words: string[]) => markMatches(body, words).map(({text, matches}) => (matches ? `[${text}]` : text)).join('')

it('marks what matched, as it was written', () => {
  expect(show('The Lake and the lakeside', ['lake', 'lakeside'])).toBe('The [Lake] and the [lakeside]')
  expect(show('costs $5 (or so)', ['$5', '('])).toBe('costs [$5] [(]or so)')
  expect(show('no words given', [])).toBe('no words given')
})

it('starts near the first match in a long message', () => {
  const long = `${'word '.repeat(40)}the lake is cold`
  expect(show(long, ['lake'])).toMatch(/^…word .*\[lake\] is cold$/)
  expect(show(long, ['lake']).length).toBeLessThan(60)
})

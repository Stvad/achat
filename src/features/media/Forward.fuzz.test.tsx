import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {toOutgoing} from '../../../shared/markdown'
import {quoted} from './Forward'

// Somebody else's words in a forwarded text, and this person's own below: nothing of the first may look like the second.

const theirs = fc.array(fc.oneof(
  fc.constantFrom('\n', '\r', '\r\n', '\u2028', '\u2029', '\v', '\f', '\u0085', ' ', '\t'),
  fc.constantFrom('THEIRS', '@room', '> ', '>', '- ', '1. ', '# ', '```', '```js', '`', '*', '**', '_', '~~', '---', '\n|---|\n', '|', '\\', '[', '](https://x.org)', '<b>', '</blockquote>', '&gt;', '\uE000', '\uE100'),
), {maxLength: 25}).map(parts => parts.join(''))

fuzz('all of a forwarded text stays in its quote, and calls nobody', 500, fc.property(theirs, body => {
  const {formatted, mentions_room} = toOutgoing({body: `${quoted(`THEIRS${body}`)}MINE`})
  const page = new DOMParser().parseFromString(formatted!, 'text/html').body
  expect(mentions_room).toBe(false)
  page.querySelectorAll('blockquote').forEach(quote => {
    expect(quote.textContent).not.toContain('MINE')
    quote.remove()
  })
  expect(page.textContent!.trim()).toBe('MINE')
}))

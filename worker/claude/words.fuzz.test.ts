// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {inWords, LANGUAGES, quote, readable, withinMessage} from './words'

const word = fc.constantFrom('WORD', 'SECRET', 'X')
const piece = fc.oneof(
  {weight: 3, arbitrary: word}, {weight: 3, arbitrary: fc.constantFrom('\n', '\n\n')},
  {weight: 4, arbitrary: fc.tuple(fc.constantFrom('\n```', '\n````', '\n  ```', '\n\t```', '```', '\n> ```', '\n- ```'), fc.constantFrom('', '', 'js', 'JSON', 'SECRET', 'js-X', 'X+js', 'js X', 'js\u200E', 'X\uE000', ' js'), fc.constantFrom('\n', '\n', ' \n', '\r\n', '\u2028', '')).map(parts => parts.join(''))},
  fc.constantFrom(' ', '`', '~~~\n', '> ', '- ', '# ', '| ', '|', '<', '│ '),
)
const words = fc.array(piece, {maxLength: 16}).map(all => all.join(''))

const capitals = (text: string) => text.replace(/[^A-Z]/g, '').split('').sort().join('')

for (const [name, write, kept] of [
  ['hides nothing of a session’s words but names of common languages, in either version', withinMessage, LANGUAGES],
  ['hides nothing at all of words that somebody approves something by', readable, new Set<string>()],
] as const) fuzz(name, 500, fc.property(words, words => {
  const {body, formatted_body: html} = inWords(quote(write(words)))
  expect(capitals(body as string)).toBe(capitals(words))
  if (html === undefined) return
  const hidden = [...(html as string).matchAll(/class="language-([^"]*)"/g)].map(([, language]) => language)
  expect(hidden.filter(language => !kept.has(language.toLowerCase()))).toEqual([])
  expect(capitals((html as string).replace(/<[^>]*>/g, ' ') + hidden.join())).toBe(capitals(words))
}))

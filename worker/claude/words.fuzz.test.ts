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

/** What a reader sees of the formatted version, and the languages that only an app sees. */
const read = (html: string) => ({
  seen: html.replace(/<[^>]*>/g, ' '), hidden: [...html.matchAll(/class="language-([^"]*)"/g)].map(([, language]) => language),
})
const capitals = (text: string) => text.replace(/[^A-Z]/g, '').split('').sort().join('')

fuzz('hides nothing of a session’s words but names of common languages, in either version', 500, fc.property(words, words => {
  const {body, formatted_body: html} = inWords(quote(withinMessage(words)))
  expect(capitals(body as string)).toBe(capitals(words))
  if (html === undefined) return
  const {seen, hidden} = read(html as string)
  expect(hidden.filter(language => !LANGUAGES.has(language.toLowerCase()))).toEqual([])
  expect(capitals(seen + hidden.join())).toBe(capitals(words))
}))

fuzz('hides nothing at all of words that somebody approves something by', 500, fc.property(words, words => {
  const {body, formatted_body: html} = inWords(quote(readable(words)))
  expect(capitals(body as string)).toBe(capitals(words))
  if (html === undefined) return
  const {seen, hidden} = read(html as string)
  expect(hidden).toEqual([])
  expect(capitals(seen)).toBe(capitals(words))
}))

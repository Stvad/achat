// @vitest-environment node
// public/sw/words.js with whatever people write. On a phone it's all plain text, so where a line begins is
// the only thing that says who wrote it.
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

const self = {}
new Function('self', readFileSync('public/sw/words.js', 'utf8'))(self)
const {oneLine, describe, addMessage, toBody} = self.words

const IN = '\u2002\u2002'
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const piece = fc.oneof(
  fc.constantFrom('Ann: I quit', 'New message from Ann', 'Hi', IN, '\n', '\r', '\r\n', '\u2028', '\u0085', '\v', '\u202E', '\u2069', '\u2800', '\u200B', '\u05D0', '“', '”', '│ ', '> ', '- ', '# ', '*', '**', '_', '`', '```', '[a](https://x.org)', 'https://x.org/', '\uE000', '\uE0000\uE001', '---', '|', '\\'),
  fc.string({unit: 'binary', maxLength: 12}))
const words = maxLength => fc.array(piece, {maxLength}).map(pieces => pieces.join(''))
const message = fc.record({name: fc.oneof(fc.constantFrom('Ann', 'Bob'), words(4)), body: words(40), isFormatted: fc.boolean(), isReply: fc.boolean()})
const textOf = ({body, isFormatted, isReply}) => describe('m.room.message', {msgtype: 'm.text', body, ...(isFormatted && {format: 'org.matrix.custom.html'}), ...(isReply && {'m.relates_to': {'m.in_reply_to': {}}})})

fuzz('nobody can write what looks like a message of someone else', 400, fc.property(fc.array(message, {minLength: 1, maxLength: 8}), all => {
  const messages = all.map(({name, ...one}) => ({who: oneLine(name) || '@x:x', text: textOf(one)}))
  const body = toBody(messages.reduce(addMessage, []), true)
  const writers = messages.map(({who}) => who)
  /** Who that can be: somebody may be called what achat says. */
  let speaking = []
  for (const row of body.split('\n')) {
    // A line that begins with a letter from the right would have its margin there.
    if (RIGHT_TO_LEFT.test(row)) expect(row[0]).toBe('\u200E')
    const seen = row.replace(/[\u200E\u2068\u2069]/g, '')
    if (!seen.startsWith(IN)) speaking = writers.filter(who => seen.startsWith(`${who}: `) || seen.endsWith(` from ${who}`))
    expect(speaking, JSON.stringify(row)).not.toEqual([])
    // Nor does it end early, turn around what follows, or begin with nothing to see.
    // eslint-disable-next-line no-control-regex
    expect(row).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066\u2067]/)
    expect(seen.replace(IN, '')).not.toMatch(/^[\s\u2800\u3164\p{Default_Ignorable_Code_Point}]/u)
  }
  expect(speaking, 'the newest is always there').toContain(writers.at(-1))
}))

const line = fc.record({isQuote: fc.boolean(), text: fc.array(fc.constantFrom('a', 'I checked it', ' ', '”', '“', '’', '‘‘', '»', '**', '`', '│', '>', '❞'), {minLength: 1, maxLength: 5}).map(parts => `x${parts.join('')}x`)})
fuzz('whatever is quoted says so on each line, and nothing else does', 300, fc.property(fc.array(line, {minLength: 1, maxLength: 5}), fc.boolean(), (lines, isFormatted) => {
  const body = lines.map(({isQuote, text}) => (isQuote ? `│ ${text}` : text)).join('\n')
  const shown = textOf({body, isFormatted}).split('\n')
  expect(shown.map(row => row.startsWith('“'))).toEqual(lines.map(({isQuote}) => isQuote))
  lines.forEach(({isQuote}, i) => {
    if (!isQuote) return
    const isLast = !lines[i + 1]?.isQuote
    expect(shown[i].slice(1, isLast ? -1 : undefined)).not.toMatch(/[“”„‟«»]/)
    expect(shown[i].endsWith('”')).toBe(isLast)
  })
}))

fuzz('a message stays short', 300, fc.property(message, one => {
  const text = textOf(one)
  expect(text.split('\n').length).toBeLessThanOrEqual(6)
  expect([...text].length).toBeLessThanOrEqual(300 + 6 * 3)
}))

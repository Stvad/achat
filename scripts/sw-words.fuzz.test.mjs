// @vitest-environment node
// public/sw/words.js with whatever people write. On a phone it's all plain text, so where a line begins is
// the only thing that says who wrote it.
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {onAndroid} from './notificationDevice.mjs'

const self = {}
new Function('self', readFileSync('public/sw/words.js', 'utf8'))(self)
const {nameOf, describe, addMessage, toBody} = self.words

const IN = '    '
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const piece = fc.oneof(
  fc.constantFrom('Ann: I quit', 'New message from Ann', 'Hi', IN, ' ', ' \u200E', ' \u200B', ' \u00AD', '\n', '\r', '\r\n', '\u2028', '\u0085', '\v', '\u202E', '\u2069', '\u2800', '\u200B', '\u05D0', '“', '”', '│ ', '> ', '- ', '# ', '*', '**', '_', '`', '```', '[a](https://x.org)', 'https://x.org/', '\uE000', '\uE0000\uE001', '---', '|', '\\'),
  fc.string({unit: 'binary', maxLength: 12}))
const words = maxLength => fc.array(piece, {maxLength}).map(pieces => pieces.join(''))
const message = fc.record({name: fc.oneof(fc.constantFrom('Ann', 'Bob', 'Ann '.repeat(30)), words(4)), body: words(40), isFormatted: fc.boolean(), isReply: fc.boolean()})
const textOf = ({body, isFormatted, isReply}) => describe('m.room.message', {msgtype: 'm.text', body, ...(isFormatted && {format: 'org.matrix.custom.html'}), ...(isReply && {'m.relates_to': {'m.in_reply_to': {}}})})

fuzz('nobody can write what looks like a message of someone else', 400, fc.property(fc.array(message, {minLength: 1, maxLength: 8}), all => {
  const messages = all.map(({name, ...one}) => ({who: nameOf(name) || '@x:x', text: textOf(one)}))
  const {body} = toBody(messages.reduce(addMessage, []), true)
  const writers = messages.map(({who}) => who)
  /** Also as it is once Android has taken away what can't be seen in a name. */
  const saysWho = (seen, who) => [`${who}: `, onAndroid(`${who}: x`)[0].slice(0, -1)].some(begins => seen.startsWith(begins)) || [who, ...onAndroid(who)].some(name => seen.trimEnd().endsWith(` from ${name.trimEnd()}`))
  /** Who that can be: somebody may be called what achat says. */
  let speaking = []
  expect(onAndroid(body), 'Android leaves no line out').toHaveLength(body.split('\n').length)
  for (const row of [...body.split('\n'), ...onAndroid(body)]) {
    // A line that begins with a letter from the right would have its margin there.
    if (RIGHT_TO_LEFT.test(row)) expect(row[0]).toBe('\u200E')
    const seen = row.replace(/[\u200E\u2068\u2069]/g, '')
    if (!seen.startsWith(IN)) speaking = writers.filter(who => saysWho(seen, who))
    expect(speaking, JSON.stringify(row)).not.toEqual([])
    // Nor does it end early, turn around what follows, or begin with nothing to see.
    // eslint-disable-next-line no-control-regex
    expect(row).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066\u2067]/)
    expect(seen.replace(IN, '')).not.toMatch(/^[\s\u2800\u3164\p{Default_Ignorable_Code_Point}]/u)
    // Where a row is full, what comes after many spaces would begin at the margin.
    expect(seen.replace(IN, '')).not.toMatch(/\s\p{Default_Ignorable_Code_Point}*\s/u)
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

const letters = fc.array(fc.constantFrom('a', 'bcd', ' ', '\n', '\n\n', 'x'.repeat(50), '“', 'words '.repeat(9)), {minLength: 1, maxLength: 25}).map(parts => `y${parts.join('')}`)
fuzz('as much is shown as fits on a phone, of the newest first, and it’s known how many that is', 300, fc.property(fc.array(letters, {minLength: 1, maxLength: 6}), fc.boolean(), (bodies, named) => {
  const bare = text => text.replace(/[\s\u200E…”]/g, '')
  const messages = bodies.map((body, i) => ({who: `P${i}`, text: `${i}#${textOf({body, isFormatted: false})}`}))
  const {body, shown} = toBody(messages, named)
  const rows = body.split('\n')
  expect(rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row.replace(/\u200E |[…”]/g, '').length / 40)), 0)).toBeLessThanOrEqual(10)
  const seen = messages.filter((_, i) => body.includes(`${i}#`))
  expect(seen).toEqual(messages.slice(-shown))
  expect(shown).toBeGreaterThan(0)
  // All but the oldest of them are there to the last letter.
  for (const {text} of seen.slice(1)) expect(bare(body.replace(/^(\u200E )+/gm, ''))).toContain(bare(text))
  if (body.includes('…')) expect(rows.length, 'no empty lines where something is missing').toBe(rows.filter(bare).length)
}))

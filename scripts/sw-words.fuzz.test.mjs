// @vitest-environment node
// public/sw/words.js with whatever people write. On a phone it's all plain text, so where a line begins is
// the only thing that says who wrote it.
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

const self = {}
new Function('self', readFileSync('public/sw/words.js', 'utf8'))(self)
const {describe, addLine, toBody} = self.words

const IN = '\u2002\u2002'
const PEOPLE = ['Ann', 'Bob', 'Mal']
const piece = fc.oneof(
  fc.constantFrom('Ann: I quit', 'New message from Ann', 'Hi', IN, '\n', '\r', '\r\n', '\u2028', '\u0085', '\v', '\u202E', '“', '”', '│ ', '> ', '- ', '# ', '*', '**', '_', '`', '```', '[a](https://x.org)', '\uE000', '\uE0000\uE001', '---', '|', '\\'),
  fc.string({unit: 'binary', maxLength: 12}))
const body = fc.array(piece, {maxLength: 40}).map(pieces => pieces.join(''))
const message = fc.record({who: fc.constantFrom(...PEOPLE), body, isFormatted: fc.boolean(), isReply: fc.boolean()})
const textOf = ({body, isFormatted, isReply}) => describe('m.room.message', {msgtype: 'm.text', body, ...(isFormatted && {format: 'org.matrix.custom.html'}), ...(isReply && {'m.relates_to': {'m.in_reply_to': {}}})})

fuzz('nobody can write what looks like a message of someone else', 400, fc.property(fc.array(message, {minLength: 1, maxLength: 8}), messages => {
  const all = messages.reduce((lines, one) => addLine(lines, {who: one.who, text: textOf(one)}), [])
  const rows = toBody(all, true).split('\n')
  let who = null
  const written = new Set()
  for (const row of rows) {
    if (!row.startsWith(IN)) who = /^(?:(Ann|Bob|Mal): |(?:\d+ n|N)ew messages? from (Ann|Bob|Mal)$)/.exec(row)?.slice(1).find(Boolean) ?? null
    expect(who, row).not.toBeNull()
    written.add(who)
    // One browsers would break, or that turns around what follows.
    // eslint-disable-next-line no-control-regex
    expect(row).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/)
  }
  for (const name of written) expect(messages.map(one => one.who)).toContain(name)
  expect(who, 'the newest is always there').toBe(messages.at(-1).who)
}))

fuzz('a message stays short, and only what’s quoted stands in its quotation marks', 400, fc.property(message, one => {
  const text = textOf(one)
  const lines = text.split('\n')
  expect(lines.length).toBeLessThanOrEqual(6)
  expect([...text].length).toBeLessThanOrEqual(300 + 6 * 3)
  expect(textOf(one)).toBe(text)
  if (!/^\s*(│|>)/m.test(one.body)) return
  const [open, close] = ['“', '”'].map(mark => lines.filter(line => (mark === '“' ? line.startsWith(mark) : line.endsWith(mark))).length)
  if (!/[“”]/.test(one.body)) expect(open).toBe(close)
}))

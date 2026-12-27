import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {toHtml} from '../../../shared/markdown'
import {endsInCode} from './code'

// What's sent decides what is code. Someone who is still writing can end it in any of these ways.

const HERE = 'HERE'
const endsFor = (text: string) => ['`', ...(text.match(/`{3,}/g) ?? []).flatMap(fence => [`\n${fence}`, `\n  ${fence}`, `\n    ${fence}`])]
const isCode = (text: string) => new RegExp(`<code[^>]*>[^<]*${HERE}`).test(toHtml(text) ?? '')
const written = fc.array(fc.constantFrom('`', '`', '``', '```', '```js', '````', '\n', '\n', ' ', 'a', '  '), {maxLength: 14}).map(parts => parts.join(''))

fuzz('takes for code what can still become code when it’s sent, and nothing else', 500, fc.property(written, before => {
  expect(endsInCode(before)).toBe(endsFor(before).some(end => isCode(before + HERE + end)))
}))

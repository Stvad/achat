import {parse, type Token} from 'acorn'
import fc from 'fast-check'
import {expect} from 'vitest'
import type {CodePart} from '@/app/extensionPoints'
import {fuzz} from '@/fuzz.testing'
import {colourCode} from './colourCode'
import {partsIn} from './partsIn'

const piece = fc.constantFrom(
  'a', ' b ', 'f(a)', '(', ')', '{', '}', '[', ']', ';', '\n', '\r\n', '\u2028', ',', '=', '/', '/a/', '/[/*]/', '/[`]/g', '/*', '*/', '//', '<!--', '-->', '`', '${', '\'', '"', '\'/*\'', '1', '++', 'if (a) ', 'return ', '=> ', 'a: ', 'class A ', '#b', '\\', '\u{1F389}',
)
const code = fc.array(piece, {maxLength: 12}).map(all => all.join(''))
const tokensOf = (code: string) => {
  const tokens: Token[] = []
  parse(code, {ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, onToken: tokens})
  return tokens.map(({start, end}) => code.slice(start, end))
}

fuzz('what looks like a comment is nothing that runs, and everything else that isn’t blank is', 2000, fc.property(code, code => {
  let parts: readonly CodePart[]
  try { parts = colourCode(code) } catch { return }
  let without = code
  for (const {start, end, colour} of parts.toReversed()) if (colour === 'comment') without = without.slice(0, start) + (/[\n\r\u2028\u2029]/.test(code.slice(start, end)) ? '\n' : ' ') + without.slice(end)
  expect(tokensOf(without)).toEqual(tokensOf(code))
  expect(parts.every(({start, end}, i) => start < end && start >= (parts[i - 1]?.end ?? 0)), 'in order, and not one over another').toBe(true)
}))

const lengths = fc.array(fc.nat({max: 6}), {maxLength: 10})
fuzz('cuts colours where the code is cut, and nowhere else', 300, fc.property(lengths, fc.array(fc.tuple(fc.nat({max: 3}), fc.integer({min: 1, max: 12})), {maxLength: 10}), (lengths, steps) => {
  const all = lengths.reduce((sum, length) => sum + length, 0)
  let at = 0
  const parts = steps.flatMap(([gap, length], i): CodePart[] => {
    const start = at + gap
    at = start + length
    return at <= all ? [{start, end: at, colour: i % 2 ? 'string' : 'number'}] : []
  })
  const colourAt = (those: readonly CodePart[], at: number) => those.find(({start, end}) => start <= at && at < end)?.colour
  const cut = partsIn(lengths, parts)
  expect(cut).toHaveLength(lengths.length)
  expect(lengths.flatMap((length, i) => Array.from({length}, (_, at) => colourAt(cut[i], at)))).toEqual(Array.from({length: all}, (_, at) => colourAt(parts, at)))
  expect(cut.flatMap((those, i) => those.filter(({start, end}) => start < 0 || start >= end || end > lengths[i]))).toEqual([])
}))

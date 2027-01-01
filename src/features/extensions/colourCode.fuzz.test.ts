import fc from 'fast-check'
import ts from 'typescript'
import {expect, it} from 'vitest'
import type {CodePart} from '@/app/extensionPoints'
import {fuzz} from '@/fuzz.testing'
import {colourCode} from './colourCode'
import {partsIn} from './partsIn'

const piece = fc.constantFrom(
  'a', ' b ', 'f(a)', '(', ')', '{', '}', '[', ']', ';', '\n', '\r\n', '\u2028', ',', '=', '/', '/a/', '/[/*]/', '/[`]/g', '/*', '*/', '//', '<!--', '-->', '`', '${', '\'', '"', '\'/*\'', '1', '++', 'if (a) ', 'return ', '=> ', 'a: ', 'class A ', '#b', '\\', '\u{1F389}',
  'of\n', 'let of = 1\n', 'b = a ? 1 : function () {}\n', 'b = a ? 1 : class {}\n', '/ \'/ ', '// \' / f()', '/* \' / f() // */', '/f()/g', '/=',
)
const code = fc.array(piece, {maxLength: 12}).map(all => all.join(''))
/** What TypeScript takes for what, which has nothing to do with the parser that gives the colours. Null for what it doesn't understand. */
const judge = (code: string) => {
  const file = ts.createSourceFile('x.js', code, {languageVersion: ts.ScriptTarget.Latest}, true, ts.ScriptKind.TS) as ts.SourceFile & {parseDiagnostics: unknown[]}
  if (file.parseDiagnostics.length) return null
  const [runs, texts] = [new Set<number>(), new Set<number>()]
  const look = (node: ts.Node) => {
    const children = node.getChildren(file)
    if (children.length) return children.forEach(look)
    const isText = ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)
    for (let at = node.getStart(file); at < node.getEnd(); at++) (isText ? texts : runs).add(at)
  }
  look(file)
  return {runs, texts}
}

const found = {comments: 0, texts: 0}
fuzz('only comments look like comments, and only texts like texts', 3000, fc.property(code, code => {
  let parts: readonly CodePart[]
  try { parts = colourCode(code) } catch { return }
  const judged = judge(code)
  if (!judged) return
  const {runs, texts} = judged
  for (const {start, end, colour} of parts) for (let at = start; at < end; at++) {
    if (colour === 'comment') expect(runs.has(at) || texts.has(at), `${at} in ${JSON.stringify(code)} runs`).toBe(false)
    if (colour === 'string') expect(runs.has(at) && !/[`${}]/.test(code[at]), `${at} in ${JSON.stringify(code)} is no text`).toBe(false)
    if (colour === 'comment') found.comments++
    if (colour === 'string') found.texts++
  }
  expect(parts.every(({start, end}, i) => start < end && start >= (parts[i - 1]?.end ?? 0)), 'in order, and not one over another').toBe(true)
}))
it('looked at enough of both', () => expect(Math.min(found.comments, found.texts)).toBeGreaterThan(100))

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

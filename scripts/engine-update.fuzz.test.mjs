// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {compareFix, describe, readAdvisories} from './engine-advisories.mjs'
import {findLoose, findReaching, packageIn} from './engine-update.mjs'
import {quote} from './quote.mjs'

/** Text with what means something to GitHub in it. */
const text = fc.array(fc.oneof(fc.string({unit: 'binary'}), fc.constantFrom('`', '``', '\n', '\r', '\u2028', '@a', '#1', '<!--', '-->', '](', '> ', '|')), {maxLength: 12}).map(parts => parts.join(''))

fuzz('what somebody else wrote stays one piece of code', 300, fc.property(text, fc.integer({min: 1, max: 20}), (given, most) => {
  expect(quote(given, most)).toMatch(/^`[^`\p{C}\u2028\u2029]+`$/u)
}))

const any = fc.oneof(text, fc.constant(null), fc.constant(undefined), fc.integer())
const advisory = fc.record({
  ghsa_id: fc.oneof(fc.constant('GHSA-pmx6-3xfv-mh87'), any), cve_id: any, summary: any, severity: any, state: fc.constant('published'), published_at: any, withdrawn_at: fc.constant(null),
  vulnerabilities: fc.oneof(fc.constant(null), fc.array(fc.record({package: fc.oneof(fc.constant(null), fc.record({name: any})), vulnerable_version_range: any, patched_versions: any}), {maxLength: 3})),
})
fuzz('any advisory can be said, with what’s theirs only as code', 300, fc.property(fc.array(advisory, {maxLength: 3}), answer => {
  for (const each of readAdvisories(answer)) {
    const {title, body} = describe(each)
    expect(title).toMatch(/GHSA-pmx6-3xfv-mh87: compare it with the engine$/)
    expect(body.replace(/`[^`\n]*`/g, '').replace(/^<!-- advisory: \S+ -->/, '')).not.toMatch(/@a|#1\b|<!--/)
  }
}))

const version = fc.tuple(fc.nat(2), fc.nat(3), fc.nat(3)).map(parts => parts.join('.'))
fuzz('a version before the fix, and in the range, is never called fixed', 300, fc.property(version, version, version, (ours, from, fixed) => {
  const number = each => each.split('.').reduce((sum, part) => sum * 10 + Number(part), 0)
  const isAffected = number(ours) >= number(from) && number(ours) < number(fixed)
  expect(compareFix({range: `>= ${from}, < ${fixed}`, fixed}, ours)).toBe(isAffected ? 'affected' : 'fixed')
}))

// ——— What Sable wrote in its Cargo.toml and its code ———

const mixed = (...lists) => fc.tuple(...lists).chain(all => fc.shuffledSubarray(all.flat(), {minLength: all.flat().length}))
const some = parts => fc.subarray(parts)
/** The package `real`, in the ways that TOML has. The first two are the usual ones. */
const PACKAGES = [
  '[package]\nname = "real"', '[package]\nversion = "1.0.0"\n# about\n\nname = "real"', '[ package ]\nname = "real"', '["package"]\nname = "real"', "['package'] # a\nname = 'real'", '\t[package]\nname = "real"', '[package]\r\nname = "real"\r',
  '["p\\u0061ckage"]\nname = "real"', '[package]\n"name" = "real"', '[package]\n"n\\u0061me" = "real"', '[package]\nname="real"', '[package]\nname = """real"""', '[package]\nname = "re\\u0061l"', '[package.metadata]\na = 1\n[package]\nname = "real"',
  '[package]\nkeywords = [\n"a",\n]\nname = "real"', '[package]\nabout = """\nname = "decoy"\n"""\nname = "real"', "[package]\nabout = '''\n[package]\nname = \"decoy\"\n'''\nname = \"real\"", '[package]\nmetadata = {name = "decoy"}\nname = "real"',
]
/** These can only stand before the first table. */
const FIRST = ['package.name = "real"', 'package = {name = "real"}', '"package" . name = "real"', '"p\\u0061ckage".name = "real"']
/** None of these says what the package is called. */
const USUAL = ['# [package]\n# name = "decoy"', '[workspace]', '[[bin]]\nname = "decoy"', '[lib]\nname = "decoy"', '[dependencies]\nother = {package = "decoy"}']
const DECOYS = [
  ...USUAL, '# a\u2028[package]\u2028name = "decoy"', '[dependencies.another]\npackage = "decoy"',
  ' [g.x]\nname = "decoy"', '[a]\ntext = """\n[package]\nname = "decoy"\n"""', "[b]\ntext = '''\n[package]\nname = \"decoy\"\n'''", '[c]\nlist = [\n["package"],\n]', '[ d ]\nname = "decoy"', '[e."package"]\nname = "decoy"', '[f]\npackage.name = "decoy"',
]
const oneOf = parts => fc.constantFrom(...parts).map(each => [each])
const manifest = fc.oneof(
  mixed(oneOf(PACKAGES), some(DECOYS)).map(parts => ({parts, name: 'real'})),
  fc.tuple(fc.constantFrom(...FIRST), mixed(some(DECOYS))).map(([first, rest]) => ({parts: [first, ...rest], name: 'real'})),
  mixed(some(DECOYS)).map(parts => ({parts, name: null})),
)
fuzz('a Cargo.toml has the name that Cargo sees, or is refused', 1000, fc.property(manifest, ({parts, name}) => {
  let found
  try {
    found = packageIn(`${parts.join('\n')}\n`)
  } catch {
    return
  }
  expect(found).toBe(name)
}))
fuzz('a Cargo.toml written in the usual way isn’t refused', 300, fc.property(mixed(oneOf(PACKAGES.slice(0, 2)), some(USUAL)), parts => {
  expect(packageIn(`${parts.join('\n')}\n`)).toBe('real')
}))

const folder = fc.array(fc.constantFrom('a', 'a-b'), {maxLength: 3}).map(parts => parts.join('/'))
const crates = fc.uniqueArray(fc.tuple(folder.filter(Boolean), fc.constantFrom('used', 'other')), {selector: ([at]) => at, maxLength: 6})
fuzz('a Rust file is left out only if the nearest crate around it is one that the engine does without', 500, fc.property(crates, folder, fc.constantFrom('x.rs', 'X.RS', 'Cargo.toml', 'x.md'), (known, at, file) => {
  const parts = at.split('/')
  const nearest = parts.map((_, i) => parts.slice(0, parts.length - i).join('/')).map(each => known.find(([where]) => where === each)?.[1]).find(Boolean)
  const path = at ? `${at}/${file}` : file
  expect(findLoose([path], new Map(known), new Set(['used']))).toEqual(file !== 'x.md' && nearest !== 'other' ? [path] : [])
}))

/** Lines, and whether they take in a file from elsewhere. */
const LINES = {
  rs: [['let a = 1;', false], ['mod a;', false], ['include_str!("a/b.txt")', false], ['#[path = "a/b.rs"] mod b;', false], ['// see a path', false], ['include!("../a.rs")', true], ['x(include_str!("a.txt"), include_bytes! ("/b"))', true], ['#[path = "../a.rs"]', true], ['#[path=r"/a.rs"] mod a;', true], ['include!(concat!("a", "b"))', true], ['++ include!("../a.rs")', true]],
  toml: [['version = "1.0.0"', false], ['path = "src/a.rs"', false], ['a = {path = "../a"}', true], ['path = "/a"', true], ['"path" = "b"', true]],
}
const fileOf = (kind, paths) => fc.record({path: fc.constantFrom(...paths), lines: fc.array(fc.tuple(fc.constantFrom('+', '-'), fc.constantFrom(...LINES[kind])), {minLength: 1, maxLength: 5})})
const files = fc.uniqueArray(fc.oneof(fileOf('rs', ['a/b.rs', '-- a.rs', 'a b/c.rs']), fileOf('toml', ['Cargo.toml', 'a/Cargo.toml'])), {selector: ({path}) => path, maxLength: 4})
fuzz('a file that takes in one from elsewhere since then is found, and no other', 500, fc.property(files, those => {
  const diff = those.map(({path, lines}) => `diff --git a/${path} b/${path}\nindex 1234567..89abcde 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${lines.map(([sign, [line]]) => `${sign}${line}\n`).join('')}`).join('')
  expect(findReaching(diff)).toEqual(those.filter(({lines}) => lines.some(([sign, [, reaches]]) => sign === '+' && reaches)).map(({path}) => path))
}))

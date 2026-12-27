// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {compareFix, describe, readAdvisories} from './engine-advisories.mjs'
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

// @vitest-environment node
import {expect, it} from 'vitest'
import {compareFix, describe, findOpen, idOfIssue, idsInPatch, judge, readAdvisories, versionIn} from './engine-advisories.mjs'

/** As GitHub answered on 27 December 2026, with what we read of it. */
const published = ([ghsa_id, cve_id, severity, name, vulnerable_version_range, patched_versions], more) =>
  ({ghsa_id, cve_id, severity, summary: 'What it’s about', state: 'published', published_at: '2026-12-17T19:06:06Z', withdrawn_at: null, vulnerabilities: [{package: {ecosystem: 'rust', name}, vulnerable_version_range, patched_versions}], ...more})
const ANSWER = [
  ['GHSA-pmx6-3xfv-mh87', null, 'medium', 'matrix-sdk', '<= 0.20.0', '0.20.1'],
  ['GHSA-45gv-27rj-p9hg', null, 'critical', 'matrix-sdk-crypto', '<= 0.20.0', '0.20.1'],
  ['GHSA-5wm5-prvm-whmh', null, 'critical', 'matrix-sdk', '>= 0.12.0, <= 0.20.0', '0.20.1'],
  ['GHSA-275g-g844-73jh', 'CVE-2025-53549', 'medium', 'matrix-sdk', '>= 0.11, < 0.13', '0.13'],
  ['GHSA-x958-rvg6-956w', 'CVE-2025-48937', 'high', ' matrix-sdk-crypto', '>= 0.8.0, < 0.11.1', '0.11.1, 0.12.0'],
  ['GHSA-9ggc-845v-gcgv', 'CVE-2024-34353', 'medium', 'matrix-sdk-crypto', '0.7.0', '0.7.1'],
  ['GHSA-vp68-2wrm-69qm', 'CVE-2022-39252', 'low', 'matrix-sdk-crypto', '< 0.5', '0.6'],
].map(each => published(each))
const at = (version, named = []) => ({versions: {'matrix-sdk': version, 'matrix-sdk-crypto': version}, named})
const openAt = (ours, newest) => findOpen(readAdvisories(ANSWER), ours, newest).map(({id}) => id)

it('finds nothing in a version that has every fix', () => {
  expect(openAt(at('0.21.0'), at('0.21.0'))).toEqual([])
})

it('finds what neither our version nor Sable’s newest has the fix of', () => {
  expect(openAt(at('0.20.0'), at('0.20.0'))).toEqual(['GHSA-pmx6-3xfv-mh87', 'GHSA-45gv-27rj-p9hg', 'GHSA-5wm5-prvm-whmh'])
  expect(openAt(at('0.20.0'), at('0.20.1'))).toEqual([])
  expect(openAt(at('0.11.0'), at('0.11.1'))).toEqual(['GHSA-pmx6-3xfv-mh87', 'GHSA-45gv-27rj-p9hg', 'GHSA-275g-g844-73jh'])
})

it('takes the fix as there when a changelog names it before the version changes', () => {
  expect(openAt(at('0.20.0'), at('0.20.0', ['GHSA-pmx6-3xfv-mh87', 'ghsa-45GV-27rj-p9hg']))).toEqual(['GHSA-5wm5-prvm-whmh'])
  expect(openAt(at('0.11.0', ['CVE-2025-53549']), at('0.11.0'))).not.toContain('GHSA-275g-g844-73jh')
})

it('says that it can’t tell instead of that all is well', () => {
  const [advisory] = readAdvisories(ANSWER)
  expect(judge(advisory, {versions: {}, named: []})).toBe('unclear')
  expect(judge({...advisory, parts: []}, at('0.21.0'))).toBe('unclear')
  for (const part of [{range: 'all of them', fixed: 'soon'}, {range: '', fixed: ''}]) expect(compareFix(part, '0.21.0')).toBe('unclear')
  expect(compareFix({range: '<= 0.20.0, 0.21.0', fixed: '0.20.1'}, '0.21.0')).toBe('unclear')
  // Both can’t be right.
  expect(compareFix({range: '<= 0.21.0', fixed: '0.20.1'}, '0.21.0')).toBe('unclear')
  // One that has no fix yet.
  expect(compareFix({range: '>= 0.12.0', fixed: ''}, '0.21.0')).toBe('affected')
  expect(compareFix({range: '< 0.9.0', fixed: ''}, '0.21.0')).toBe('fixed')
  expect(compareFix({range: 'odd', fixed: '0.22.0'}, '0.21.0')).toBe('affected')
})

it('leaves out what was taken back, and what isn’t one', () => {
  const [one] = ANSWER
  expect(readAdvisories([{...one, withdrawn_at: '2026-12-18T00:00:00Z'}, {...one, state: 'draft'}, {...one, ghsa_id: 'GHSA-x --> @somebody'}, {...one, ghsa_id: null}])).toHaveLength(0)
})

it('writes what others wrote only as code, and finds its issue again', () => {
  const odd = '`@somebody` <!-- \n# [x](https://example.org) #12'
  const [advisory] = readAdvisories([published(['GHSA-pmx6-3xfv-mh87', null, odd, odd, odd, odd], {summary: odd})])
  const {title, body} = describe(advisory, at('0.20.0'))
  expect(title).toBe('matrix-rust-sdk: it can’t be told whether the engine has the fix of GHSA-pmx6-3xfv-mh87')
  expect(body.replace(/`[^`\n]*`/g, '')).not.toMatch(/@|example|#12/)
  expect(body.split('\n').filter(line => line.startsWith('#'))).toEqual([])
  expect(idOfIssue(body)).toBe('GHSA-pmx6-3xfv-mh87')
  expect(idOfIssue(`Something else\n${body}`)).toBeNull()
})

it('reads the version of a crate, and of nothing else', () => {
  expect(versionIn('[package]\nauthors = ["Somebody"]\nkeywords = ["matrix"]\nname = "matrix-sdk-crypto"\nversion = "0.21.0"\n\n[dependencies]\n')).toBe('0.21.0')
  expect(versionIn('[package]\nversion.workspace = true\n\n[dependencies.serde]\nversion = "1.0.0"\n')).toBeNull()
})

it('looks in a patch only at what we say about it', () => {
  expect(idsInPatch('The fix of GHSA-pmx6-3xfv-mh87.\n\ndiff --git a/x b/x\n+GHSA-45gv-27rj-p9hg')).toEqual(['GHSA-pmx6-3xfv-mh87'])
})

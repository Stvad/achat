// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {readClaims} from '../src/features/extensions/code.ts'
import githubIssues from './github-issues.js'

const {find} = githubIssues({textLinksFacet: {of: links => links}})

it('links a number to its issue, by its place in the text', () => {
  expect(find('see #17, #18')).toEqual([
    {start: 4, end: 7, href: 'https://github.com/Stvad/achat/issues/17'}, {start: 9, end: 12, href: 'https://github.com/Stvad/achat/issues/18'},
  ])
})

it.each([
  ['#17', ['#17']], ['see #17, #18 and (#19).', ['#17', '#18', '#19']], ['fixed in #5!', ['#5']], ['“#6”', ['#6']], ['is it #7?', ['#7']],
  ['#17/#18+#19-#20', ['#17', '#18', '#19', '#20']], ['„#6“, （#7）', ['#6', '#7']], ['\uFFFC#7', []], ['\uFFFC #7', ['#7']],
  ['PR#17', []], ['a#17b', []], ['#17b', []], ['#17é', []], ['é#17', []], ['# 17', []], ['#', []], ['#0', []], ['#017', []], ['##17', []],
  ['example.com/#17', []], ['example.com/#a/#17', []], ['page.html#17', []], ['&#17;', []], ['#3.5', []], ['#1,000', []], ['#12345678', []], ['#fff', []], ['#1_a', []],
])('finds in %j the issues %j', (text, found) => expect(find(text).map(({start, end}) => text.slice(start, end))).toEqual(found))

it('says what it is', () => {
  expect(readClaims(readFileSync(new URL('github-issues.js', import.meta.url), 'utf8'))).toEqual({
    name: 'GitHub issue links', description: 'Makes a link of a number like #123: to that issue or pull request of github.com/Stvad/achat.',
  })
})

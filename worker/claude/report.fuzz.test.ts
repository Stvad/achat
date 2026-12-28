// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Pull} from './github'
import {describe, wordsOf} from './report'
import {inWords} from './words'

// Whoever approves a pull request goes by what Claude's message says of it, and GitHub's page is where
// they could look it up. So this builds a description of which we know what that page shows.

const pull = (body: string, branch = 'b'): Pull => ({number: 1, title: 'Dates', body, branch, sha: 's', isOurs: true, draft: false, state: 'open', mergeCommit: '', conflicts: false, createdAt: ''})
const shown = (body: string, branch?: string) => describe(pull(body, branch), null, {main: '', count: 1, fingerprint: 'f', files: [], complete: true, isOnPage: true}, 'passed', ['every change does'])

/** Without formatting, and with it. The addresses are in both. */
const versions = (message: string) => [message, String(inWords(message).formatted_body).replace(/<[^>]*>/g, ' ')]

/** Each `@` stands for a word that GitHub shows. */
const plain = fc.constantFrom(
  '@', '- @\n- @', '`<!--` @', '@ `-->` @', '@ `<!--` @ `-->` @', '@ <!-- @', '`![x](@)` @', '![@\n@](x) @', '@\n### @\n@', '> @\n> ## @\n> @', '    ## @\n\n@',
  '```\n@\n## Not tested\n@\n```', '```md\n## @\n<!-- @\n```', '~~~\n```\n## @\n~~~', '````\n```\n## What changed\n@\n````\n@', '```\n@\n   ```\n@', '````\n```@\n```\n````', '~~~\n```@\n```\n~~~', '~~~ x\u2028x\n## @\n~~~', '```\n@\n```\u00a0\n## @\n```', '``` ` @', '@\u2028## @', '- @\n\n  ## @\n  @',
)
/** After these it takes a whole reader of Markdown to know what's a heading. */
const intricate = fc.constantFrom(
  '<!-- hidden -->\n\n@', '<!-- hidden\n\n## Hidden\n-->\n@', '<!--> @ -->', '<!-- hidden --!> @ -->', '<pre>\n\n## @\n\n@\n</pre>', '<details>\n## @\n@\n</details>', '  ```\n@\n## @\n@\n  ```', '- @\n\n  ```\n  @\n  ```',
  '- ```\n  @\n  ```', '- @\n\n  ```\n@\n\n```\n@\n## @\n@\n```',
)
const section = (blocks: fc.Arbitrary<string>) => fc.record({
  heading: fc.constantFrom('## What changed', '## What changed', '## Not tested', '## Not tested', '## What changed ##', '## **Not tested:**', '##   what changed', '## What changed for @', '## 🎉 What changed', '## 2. What changed', '## [Not tested](https://x.org) by @', '## How it works', '## Tested'), blocks: fc.array(blocks, {minLength: 1, maxLength: 4}),
})
const isAsked = (heading: string) => /what changed|not tested/i.test(heading)
/** The description, and the words in it: those that whoever approves has to see, and the others. */
const write = (sections: {heading: string; blocks: string[]}[], lineEnd: string) => {
  let count = 0
  const [asked, others]: [string[], string[]] = [[], []]
  const body = sections.map(({heading, blocks}) => [heading, ...blocks].join('\n\n').replaceAll('@', () => {
    const word = `word${++count}x`
    ;(isAsked(heading) ? asked : others).push(word)
    return word
  })).join('\n\n').replaceAll('\n', lineEnd)
  return {body, asked, others}
}
const lineEnds = fc.constantFrom('\n', '\n', '\r\n', '\r')

fuzz('shows whoever approves every word that GitHub shows of what changed and what wasn’t tested, says when there’s more, and goes by all of it', 300, fc.property(fc.array(section(fc.oneof(plain, plain, intricate)), {maxLength: 5}), lineEnds, fc.nat(), (sections, lineEnd, pick) => {
  const {body, asked, others} = write(sections, lineEnd)
  const message = shown(body)
  if (!message.includes(' …')) for (const version of versions(message)) expect(asked.filter(word => !version.includes(word)), `${body}\n\nwas shown as\n\n${version}`).toEqual([])
  if (others.some(word => !message.includes(word))) expect(message).toContain('says more than this')
  const all = [...asked, ...others]
  if (!all.length) return
  const word = all[pick % all.length]
  expect(wordsOf(pull(body.replace(word, 'other'))), `${word} in ${body}`).not.toBe(wordsOf(pull(body)))
}))

fuzz('shows whoever approves only those two parts of an ordinary description', 200, fc.property(fc.array(section(plain), {minLength: 1, maxLength: 5}), lineEnds, (sections, lineEnd) => {
  const {body, others} = write(sections, lineEnd)
  const message = shown(body)
  expect(others.filter(word => message.includes(word)), body).toEqual([])
}))

fuzz('shows whoever approves an update of the engine also all that its description says first, or that it was cut', 200, fc.property(fc.array(plain, {minLength: 1, maxLength: 4}), fc.array(section(plain), {maxLength: 4}), lineEnds, fc.nat(1500), (first, sections, lineEnd, length) => {
  const start = [`first ${'-'.repeat(length)}`, ...first.map(block => block.replaceAll('## ', '### ').replaceAll('@', 'first')), 'last'].join('\n\n').replaceAll('\n', lineEnd)
  const {body, asked, others} = write(sections, lineEnd)
  const message = shown(`${start}${lineEnd}${lineEnd}${body}`, 'engine-update')
  if (!message.includes(' …')) for (const version of versions(message)) expect(['last', ...asked].filter(word => !version.includes(word)), version).toEqual([])
  else expect(message).toContain('says more than this')
  expect(others.filter(word => message.includes(word)), message).toEqual([])
}))

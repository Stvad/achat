import {describe as group, expect, it} from 'vitest'
import type {Pull} from './github'
import {describe, partsOf, wordsOf} from './report'

const pull = (body: string) => ({number: 1, title: 'Dates', body} as Pull)
const shown = (body: string) => describe(pull(body), null, null, 'passed', [])

group('what whoever approves gets to read', () => {
  it('goes on after a comment sign in code, which GitHub shows', () => {
    const body = '## What changed\nA line with `<!--` in a message stays as it is. It also turns off the warning.\n\n## Not tested\nAnything on a phone.'
    expect(shown(body)).toContain('│ A line with `<!--` in a message stays as it is. It also turns off the warning.\n│ \n│ Not tested: Anything on a phone.')
    expect(wordsOf(pull(body.replace('off', 'on')))).not.toBe(wordsOf(pull(body)))
  })

  it.each([
    ['a heading in a block of code', '## What changed\n```\n## Not tested\nan example\n```\nIt works.\n\n## Not tested\nA phone.', '```\n## Not tested\nan example\n```\nIt works.', 'A phone.'],
    ['the same heading twice', '## What changed\nOne.\n\n## Not tested\nA phone.\n\n## What changed\nTwo.', 'One.\n\nTwo.', 'A phone.'],
    ['a heading with marks around it', '## What changed ##\nOne.\n\n## **Not tested:**\nA phone.', 'One.', 'A phone.'],
    ['more than words in a heading', '## 🎉 What changed\nOne.\n\n## How\nTwo.\n\n## `Not tested`\nA phone.', 'One.', 'A phone.'],
    ['a link for a heading', '## What changed\nOne.\n\n## How\nTwo.\n\n## [What changed](https://x.org) as well\nThree.', 'One.\n\n## [What changed](https://x.org) as well\nThree.', '(it doesn’t say)'],
    ['a comment and a picture', '## What changed\nOne.\n<!-- a remark -->\n![Before](https://x.org/a.png)\n\n## Other\nTwo.', 'One.\n<!-- a remark -->\n![Before](https://x.org/a.png)\n\n## Other\nTwo.', '(it doesn’t say)'],
    ['other parts, which stay out', '## Why\nThree.\n\n## What changed\nOne.\n\n## How\nTwo.\n\n## Not tested\nA phone.', 'One.', 'A phone.'],
  ])('has all of both parts with %s', (_, body, changed, untested) => expect(partsOf(pull(body))).toMatchObject({changed, untested}))

  it('ends in “…” when it’s cut, and another end is still another text', () => {
    const body = `## What changed\n${'word '.repeat(400)}`
    expect(shown(body)).toMatch(/word\s+…\n/)
    expect(wordsOf(pull(`${body}end`))).not.toBe(wordsOf(pull(body)))
  })
})

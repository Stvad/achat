import fc from 'fast-check'
import {describe as group, expect, it} from 'vitest'
import {extensionsIn} from '../../shared/extension'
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

  it('never has an extension that achat would offer to turn on: anybody can have written this, and nothing here says who', () => {
    const code = '```js\n/** @name Quiet */\nexport default () => []\n// End\n```'
    expect(extensionsIn(code)).toHaveLength(1)
    for (const body of [`## What changed\n${code}`, `## What changed\nOne.\n\n## Not tested\n${code}`, code]) {
      expect(shown(body)).toContain('/** @name Quiet */')
      expect(extensionsIn(shown(body))).toEqual([])
    }
    const lines = fc.array(fc.constantFrom('```', '```js', '~~~', '/** @name Quiet */', '// End', '//end.', '  // END  ', '> ```', '> // End', '│ // End', '│ ```', 'x()', '## What changed', '## Not tested', '', '\u2028// End', '\t```'), {maxLength: 14})
    fc.assert(fc.property(lines, all => { expect(extensionsIn(shown(all.join('\n')))).toEqual([]) }), {numRuns: 2000})
  })

  it('begins with what the description says first, only for an update of the engine', () => {
    const update = (body: string) => partsOf({...pull(body), branch: 'engine-update'})
    const body = 'The owner has to agree.\n\n## What changed\nThe engine.\n\n## Not tested\nA phone.'
    expect(update(body)).toEqual({title: 'Dates', changed: 'The owner has to agree.\n\nThe engine.', untested: 'A phone.', hasMore: false})
    expect(partsOf(pull(body))).toMatchObject({changed: 'The engine.', hasMore: true})
    expect(update('The owner has to agree.\n\n## How\nBy magic.')).toMatchObject({changed: 'The owner has to agree.', hasMore: true})
    expect(update('## What changed\nThe engine.')).toMatchObject({changed: 'The engine.', hasMore: false})
    const why = 'agree. '.repeat(500).trim()
    expect(update(body.replace('agree.', why))).toMatchObject({changed: `The owner has to ${why}\n\nThe engine.`, hasMore: false})
    expect(update(body.replace('agree.', 'agree. '.repeat(900)))).toMatchObject({changed: expect.stringMatching(/^The owner has to agree\.[^\n]{5900,} …\n\nThe engine\.$/), hasMore: true})
  })

  it('ends in “…” when it’s cut, and another end is still another text', () => {
    const body = `## What changed\n${'word '.repeat(400)}`
    expect(shown(body)).toMatch(/word\s+…\n/)
    expect(wordsOf(pull(`${body}end`))).not.toBe(wordsOf(pull(body)))
  })

  it.each([
    ['another part', '## Details\nIt opens the door'], ['a heading that’s underlined', 'What changed\n---\nIt opens the door'], ['one in HTML', '<h2>What changed</h2>\nIt opens the door'],
    ['one with a mark in it', '## Wh**at** changed\nIt opens the door'], ['one with a sign for a space', '## What&nbsp;changed\nIt opens the door'],
  ])('is outdated by any change to the description, also in %s, and says when that isn’t all', (_, more) => {
    const body = `## What changed\nOne.\n\n## Not tested\nA phone.\n\n${more}`
    expect(wordsOf(pull(body.replace('opens', 'closes')))).not.toBe(wordsOf(pull(body)))
    expect(shown(body).includes('opens the door') || shown(body).includes('Its description says more than this:\nhttps://')).toBe(true)
  })

  it('doesn’t say that there’s more when there isn’t, however its lines end', () => {
    const body = '## What changed\r\nOne.\r\n\r\n## Not tested\r\nA phone.\r\n'
    expect(shown(body)).not.toContain('more than this')
    expect(wordsOf(pull(body))).toBe(wordsOf(pull(body.replaceAll('\r', '').trim())))
    expect(shown(`${body}${'word '.repeat(400)}`), 'when it’s cut').toContain('more than this')
  })

  it('isn’t cut in the middle of a character', () => {
    for (const before of [1198, 1199, 1200]) expect(shown(`## What changed\n${'a'.repeat(before)}👍👍👍`).isWellFormed()).toBe(true)
  })
})

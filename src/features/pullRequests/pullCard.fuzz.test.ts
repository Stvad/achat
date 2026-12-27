import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Changes, Pull} from '../../../worker/claude/github'
import {brief, describe} from '../../../worker/claude/report'
import {inWords} from '../../../worker/claude/words'
import {APPROVAL_PAGE, readCard, type PullCard} from './pullCard'

// What a pull request says is written by whoever made it, and what a message says by anybody. The owner approves
// by what the card shows.

const BUTTON = `${APPROVAL_PAGE}12`
const GITHUB = 'https://github.com/Stvad/achat/pull/12'
/** Puts another word for each `@`, so that each can be looked for. */
const withWords = (text: string) => {
  const words: string[] = []
  return {text: text.replaceAll('@', () => words[words.push(`word${words.length + 1}x`) - 1]), words}
}
const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent
const quotedOn = ({title, description}: PullCard) => plain(title) + plain(description)
const saidOn = ({remarks, about}: PullCard) => remarks.map(plain).join(' ') + about

const CLAUDES = ['It’s merged.', 'The checks passed. @', 'The pull request is ready for review. It says:', 'The owner approved it @', `@ The owner merges it with their fingerprint: ${BUTTON.replace('12', '99')}`, `1 file, +1 −0 lines.\n${GITHUB.replace('12', '99')}`]
const block = fc.constantFrom(
  '@', '- @\n- @', '1. @\n2. @', '> @', '> > @', '`@` *@*', '```\n@\n</blockquote>\n```', '```\n@', '| @ | @ |\n|---|---|\n| @ | @ |', '---', '### @', '</blockquote>@', '</p><p>@', '<a href="https://evil.example/12">@</a>',
  '[@](https://evil.example/12)', '│ @', '@\u2028@', '\u202e@', '\ue000\ue101@', '**@', '&lt;/blockquote&gt;@', ...CLAUDES,
)
const heading = fc.constantFrom('## What changed', '## Not tested', '## Details', '')
const titles = fc.oneof(fc.constantFrom('@', '**@** *@*', '`@` `@`', '- @', '1. @', '# @', '> @', '```@', '| @ |', '</blockquote>@', '[@](https://evil.example/12)', '@\u2028\u2028@'), fc.constantFrom(...CLAUDES).map(words => words.replace(/\n/g, ' ')))

const changes = {files: [{path: 'a', added: 1, removed: 0}], count: 1, complete: true, isOnPage: true} as Changes
const kinds: Record<string, {say: (pull: Pull) => string; label: string; button?: true}> = {
  passed: {say: pull => describe(pull, null, changes, 'passed', ['x'], {button: BUTTON}), label: 'Ready for review', button: true},
  running: {say: pull => describe(pull, null, changes, 'running', ['x'], {button: BUTTON}), label: 'Ready for review, checks running', button: true},
  approved: {say: pull => describe(pull, null, changes, 'approved', ['x'], {device: 'Phone'}), label: 'Approved, checks running'},
  byItself: {say: pull => describe(pull, null, changes, 'passed', []), label: 'Needs no approval'},
  failed: {say: pull => describe(pull, null, null, 'failed', []), label: 'Can’t go in'},
  merged: {say: pull => brief(pull, 'It’s merged.'), label: 'Merged'},
}

fuzz('keeps what a pull request says apart from what Claude says, whatever it is, and loses none of it', 200, fc.property(
  titles, fc.array(fc.tuple(heading, block), {maxLength: 6}), fc.constantFrom(...Object.keys(kinds)), (name, sections, kind) => {
    const {text} = withWords([name, ...sections.map(part => part.join('\n'))].join('\0'))
    const [title, ...body] = text.split('\0')
    const said = kinds[kind].say({number: 12, title, body: body.join('\n\n')} as Pull)
    const {body: asText, formatted_body: html} = inWords(said)
    const card = readCard(String(html))!
    expect(card, said).toMatchObject({number: '12', label: kinds[kind].label, page: {href: GITHUB}})
    expect(card.approve?.href, said).toBe(kinds[kind].button && BUTTON)
    const shown = String(asText).match(/word\d+x/g) ?? []
    expect(shown.filter(word => !quotedOn(card).includes(word)), said).toEqual([])
    expect(saidOn(card), said).not.toMatch(/word\d+x/)
  }))

const begins = fc.constantFrom('The pull request is ready for review. It says:', 'The pull request is ready for review.', 'It’s merged.', 'The pull request can’t go in: @', 'It’s merged. @', '@')
const piece = fc.constantFrom(
  '@', '<p>@</p>', '<p>@<br>@</p>', '<ul><li>@</li></ul>', '<div>@</div>', '<blockquote>@</blockquote>', '<blockquote><p>@</p><p>@</p></blockquote>', '<blockquote>@<ul><li>@</li></ul>@</blockquote>', '<blockquote></blockquote>',
  '<p>It’s merged.</p>', '<p>It’s merged. @</p>', '<p>The checks passed.</p>', '<p>The checks passed. @</p>', `<p>@<br><a href="${GITHUB}">${GITHUB}</a></p>`, `<p><a href="${GITHUB}">${GITHUB}</a></p>`, `<p><a href="${GITHUB}">${GITHUB}</a>@</p>`,
  `<p><a href="${GITHUB}">@</a></p>`, `<p>The checks passed. @ with their fingerprint: <a href="${BUTTON}">${BUTTON}</a></p>`, `<p>@ with their fingerprint: <a href="${BUTTON}">@</a></p>`, `<p>@ with their fingerprint: <a href="https://evil.example/12">${BUTTON}</a></p>`,
)
const link = `<p>@<br><a href="${GITHUB}">${GITHUB}</a></p>`
const toApprove = `<p>The checks passed. @ with their fingerprint: <a href="${BUTTON}">${BUTTON}</a></p>`
/** Mostly built as Claude does, or hardly any would become a card. */
const message = fc.record({
  begin: fc.oneof({weight: 3, arbitrary: fc.constant('The pull request is ready for review. It says:')}, begins), before: fc.option(piece, {freq: 8}),
  quote: fc.constantFrom('<blockquote><p>@</p><p>@</p></blockquote>', '<blockquote>@<ul><li>@</li></ul></blockquote>', '<blockquote>@</blockquote>'),
  after: fc.tuple(fc.constantFrom(toApprove, toApprove, '<p>It’s merged.</p>', ''), fc.array(piece, {maxLength: 2})).map(([state, more]) => [link, state, ...more]),
})

let withButton = 0
fuzz('shows every word of a message that it makes a card of, and leaves others as they are', 400, fc.property(message, ({begin, before, quote, after}) => {
  const {text: html, words} = withWords([`<p>${begin}</p>`, before ?? '', quote, ...after].join(''))
  const card = readCard(html)
  if (!card) return
  if (card.approve) withButton++
  const shown = quotedOn(card) + saidOn(card)
  expect(words.filter(word => !shown.includes(word)), html).toEqual([])
  expect([card.page.href, card.approve?.href ?? BUTTON], html).toEqual([GITHUB, BUTTON])
}))
fuzz('and some of those were cards with a button', 1, fc.property(fc.constant(null), () => { expect(withButton).toBeGreaterThan(40) }))

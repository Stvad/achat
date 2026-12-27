import fc from 'fast-check'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, vi} from 'vitest'
import type {ComposerMode} from '@/app/composers'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {losesFormatting} from '@/chat/formatting'
import {fuzz} from '@/fuzz.testing'
import {plainToHtml, toOutgoing} from '../../shared/markdown'
import {EDIT, rewrite} from './messageActions'
import {Formatted} from './text/Formatted'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
vi.mock('@/app/route', async original => ({...await original<object>(), useRoute: () => ({threadId: null})}))

// A message of mine, maybe from another app, that is edited and sent as it is: others see the same as before,
// or achat asked first. And it doesn't ask when nothing would be lost.

/** What another app sends: its HTML, and the same as plain text, which every app writes in its own way. */
interface Piece {
  html: string
  body: string
  /** Whether the plain text says it all. */
  isKept: boolean
}
const kept = (html: string, body: string): Piece => ({html, body, isKept: true})
const lost = (html: string, body: string): Piece => ({html, body, isKept: false})
const link = (href: string, label: string) => `<a href="${href}">${label}</a>`
const [ROOM, MESSAGE] = ['https://matrix.to/#/!room:x.org?via=x.org', 'https://matrix.to/#/!room:x.org/$event']

const PIECES = [
  kept('words', 'words'), kept('2*3', '2*3'), kept('<br>', '\n'),
  kept('<strong>loud</strong>', '**loud**'), kept('<b>loud</b>', '**loud**'), lost('<b>loud</b>', 'loud'),
  kept('<em>soft</em>', '*soft*'), kept('<code>x_y_z</code>', '`x_y_z`'), lost('<code>x</code>', 'x'),
  lost('<span data-mx-spoiler>secret</span>', 'secret'), lost('<u>line</u>', 'line'),
  kept(link('https://x.org/map', 'the map'), '[the map](https://x.org/map)'), lost(link('https://x.org/map', 'the map'), 'the map'),
  kept(link('https://x.org/map', 'https://x.org/map'), 'https://x.org/map'),
  kept(link(ROOM, 'that room'), `[that room](${ROOM})`), lost(link(ROOM, 'that room'), 'that room'), lost(link('matrix:roomid/room:x.org', 'a room'), 'a room'),
  kept(link(MESSAGE, 'this message'), `[this message](${MESSAGE})`), lost(link(MESSAGE, 'this message'), 'this message'), kept(link(MESSAGE, MESSAGE), MESSAGE),
  kept(link('https://matrix.to/#/%23lake:x.org', '#lake:x.org'), '#lake:x.org'),
  kept(link('https://matrix.to/#/@ann:x.org', 'Ann'), 'Ann'), kept(link('https://matrix.to/#/%40ann%3Ax.org', 'Ann'), 'Ann'), lost(link('https://matrix.to/#/@ann:x.org', 'Ann'), '@ann:x.org'),
  kept(link('https://matrix.to/#/@ann:x.org', 'Ann'), '[Ann](https://matrix.to/#/@ann:x.org)'),
  kept(link('matrix:u/bob:x.org', '@Bob Lee'), '@Bob Lee'), lost(link('https://matrix.to/#/@bob:x.org', 'Bob'), 'Robert'),
  kept('<a href="matrix:u/cleo:x.org" data-bare-user-id="">@cleo:x.org</a>', '@cleo:x.org'),
]
/** Half of the messages have nothing to ask about, or few would get as far as being sent. */
const written = fc.oneof(...[PIECES, PIECES.filter(({isKept}) => isKept)].map(some => fc.array(fc.constantFrom(...some), {minLength: 1, maxLength: 6})))

/** Everything in it that a reader can tell apart, other than the words. Without addresses written out: every app makes links of those. */
const marksIn = (body: Element) => [...body.querySelectorAll<HTMLElement>('*:not(span, br, p), .mention')]
  .map(({localName, title, textContent}) => ({kind: localName === 'b' ? 'strong' : localName, title, textContent}))
  .filter(({title, textContent}) => title !== textContent && !textContent.startsWith('#'))
const draw = (html: string) => new DOMParser().parseFromString(renderToStaticMarkup(<Formatted roomId="!r" html={html} />), 'text/html').body
const words = (body: Element) => body.textContent.replace(/\s|\(matrix\.to\)/g, '')

fuzz('sends an edited message as it was, or asks first', 200, fc.property(written, fc.constantFrom('m.text', 'caption'), (pieces, kind) => {
  const [html, body] = [pieces.map(piece => piece.html).join(' '), pieces.map(piece => piece.body).join(' ')]
  const message = {kind: 'm.text', body: kind === 'caption' ? 'photo.jpg' : body, ...(kind === 'caption' && {caption: body}), content: {html}} as unknown as Message
  const compose = vi.fn<(mode: ComposerMode) => void>()
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  rewrite(EDIT, {message, chat: standIn({changes: {losesFormatting}}), compose})
  expect(ask.mock.calls.length, 'asks only if something would be lost').toBe(pieces.every(({isKept}) => isKept) ? 0 : 1)
  if (!compose.mock.lastCall) return
  const {text = '', mentions} = compose.mock.lastCall[0]
  const sent = toOutgoing({body: text.trim(), mentions})
  const [before, after] = [draw(html), draw(sent.formatted ?? plainToHtml(sent.body))]
  expect(words(after)).toBe(words(before))
  expect(marksIn(after)).toEqual(expect.arrayContaining(marksIn(before)))
}))

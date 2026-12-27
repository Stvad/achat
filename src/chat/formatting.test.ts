import {expect, it} from 'vitest'
import type {Mention, Message} from './api'
import {losesFormatting} from './formatting'

const loses = (body: string, html: string, mentions?: Mention[]) => losesFormatting({body, content: {html}} as unknown as Message, mentions)
const ann = {userId: '@ann:x', text: '@Ann'}

it('is fine with plain text and with what achat’s own Markdown gives back', () => {
  expect(loses('hi https://x.org', '<span data-plain-body>hi <a href="https://x.org/">https://x.org</a></span>')).toBe(false)
  expect(loses('**a** @Ann\n- b', '<strong>a</strong> <a href="https://matrix.to/#/@ann:x">@Ann</a><ul><li>b</li></ul>', [ann])).toBe(false)
  expect(loses('hi @ann:x', '<span data-plain-body>hi <a href="matrix:u/ann:x" data-bare-user-id="">@ann:x</a></span>')).toBe(false)
  expect(loses('*a*', '<p><i>a</i></p>')).toBe(false)
  expect(loses('[a](https://x.org/b)', '<a href="https://x.org/b">a</a>')).toBe(false)
})

it('is fine with what an older achat sent, which formatted less', () => {
  expect(loses('# Plan\n1. a\n   - x\n\n2. b', '# Plan<ol><li>a</li></ol><ul><li>x</li></ul><ol start="2"><li>b</li></ol>')).toBe(false)
  expect(loses('**a** b', '<b>a</b> <b>b</b>'), 'but one of two is lost here').toBe(true)
})

it.each([
  ['hidden words', 'the butler did it', '<span data-mx-spoiler>the butler did it</span>'],
  ['a link the text doesn’t mention', 'the map', '<a href="https://x.org/map">the map</a>'],
  ['a link to a message', 'this message', '<a href="https://matrix.to/#/!r:x/$e">this message</a>'],
  ['a link to a room', 'our room', '<a href="matrix:roomid/r:x">our room</a>'],
  ['a mention of someone the text calls something else', 'ann hi', '<a href="https://matrix.to/#/@ann:x">@Ann</a> hi'],
  ['a heading', 'Plan', '<h2>Plan</h2>'],
])('warns about %s', (_, body, html) => expect(loses(body, html, [ann])).toBe(true))

it('goes by the text of a file, not its name', () => {
  const withFile = (html: string) => losesFormatting({body: 'photo.jpg', caption: '**look**', content: {html}} as unknown as Message)
  expect(withFile('<strong>look</strong>')).toBe(false)
  expect(withFile('<span data-mx-spoiler>look</span>')).toBe(true)
})

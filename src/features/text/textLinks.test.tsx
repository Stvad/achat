import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it, vi} from 'vitest'
import type {TextLinks} from '@/app/extensionPoints'
import {Formatted} from './Formatted'
import {linkWords} from './textLinks'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
const matching = (pattern: RegExp, address: string): TextLinks => ({
  id: address, find: text => Array.from(text.matchAll(pattern), ({0: found, index}) => ({start: index, end: index + found.length, href: address + found.slice(1)})),
})
const LINKS = [matching(/#\d+/g, 'https://x.org/n/'), matching(/T\S+/g, 'https://x.org/t/')]
const words = (text: string) => linkWords(text, LINKS)
const link = (href: string, text: string) => `<a href="${href}" title="${href}" target="_blank" rel="noreferrer noopener">${text}</a>`
const one = link('https://x.org/n/1', '#1')
const shown = (text: string, links: readonly TextLinks[]) => renderToStaticMarkup(<>{linkWords(text, links)}</>)
const giving = (...found: unknown[]): TextLinks[] => [{id: 'x', find: () => found as never}]

it('links what each contribution finds, and keeps the rest', () => {
  expect(shown('a #1 b T2 c #1', LINKS)).toBe(`a ${one} b ${link('https://x.org/t/2', 'T2')} c ${one}`)
  expect(words('nothing <b>here</b>')).toBe('nothing <b>here</b>')
})

it('gives words that two want to the one contributed last', () => {
  expect(shown('see T#1', LINKS)).toBe(`see ${link('https://x.org/t/#1', 'T#1')}`)
})

it('puts links in order that are found in another', () => {
  expect(shown('abc', giving({start: 2, end: 3, href: 'https://x.org/2'}, {start: 0, end: 1, href: 'https://x.org/1'})))
    .toBe(`${link('https://x.org/1', 'a')}b${link('https://x.org/2', 'c')}`)
})

const HREF = 'https://x.org/'
it.each([
  [{start: -1, end: 1, href: HREF}], [{start: 0, end: 4, href: HREF}], [{start: 1, end: 1, href: HREF}], [{start: 2, end: 1, href: HREF}], [{start: 0.5, end: 1, href: HREF}],
  [{start: '0', end: 1, href: HREF}], [{start: 0, href: HREF}], [{start: 0, end: 1, href: 'javascript:alert(1)'}], [{start: 0, end: 1, href: 'mailto:a@x.org'}],
  [{start: 0, end: 1, href: 'data:text/html,x'}], [{start: 0, end: 1, href: '/here'}], [{start: 0, end: 1, href: {}}], [{start: 0, end: 1}],
])('draws no link for %j', found => expect(shown('abc', giving(found))).toBe('abc'))

it('draws the first of two that overlap, and not endlessly many', () => {
  expect(shown('abc', giving({start: 0, end: 2, href: HREF}, {start: 1, end: 3, href: HREF}))).toBe(`${link(HREF, 'ab')}c`)
  const many = Array.from({length: 1000}, (_, i) => ({start: i, end: i + 1, href: HREF}))
  expect(shown('a'.repeat(1000), giving(...many)).split('<a ')).toHaveLength(201)
})

it('says where a link goes if its words name another address', () => {
  expect(shown('see y.org', giving({start: 4, end: 9, href: HREF}))).toBe(`see ${link(HREF, 'y.org')} (x.org)`)
})

it('keeps the text when finding fails', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(shown('see #1', [LINKS[0], {id: 'x', find: () => { throw new Error('broken') }}])).toBe(`see ${one}`)
})

it.each([
  ['<strong>#1</strong> &lt;i&gt;', `<strong>${one}</strong> &lt;i&gt;`],
  ['<ul><li>see #1</li></ul>', `<ul><li>see ${one}</li></ul>`],
  ['<code>#1</code>', '<code>#1</code>'],
  ['<pre><code>x <b>#1</b></code></pre>', '<pre><code>x <b>#1</b></code></pre>'],
  ['<a href="https://y.org/">see <b>#1</b></a>', '<a href="https://y.org/" title="https://y.org/" target="_blank" rel="noreferrer noopener">see <b>#1</b></a>'],
  ['<a href="https://matrix.to/#/@bob:x.org">Bob #1</a>', '<span class="mention" title="@bob:x.org">Bob #1</span>'],
])('of %j makes %j', (html, drawn) => expect(renderToStaticMarkup(<Formatted html={html} words={words} />)).toBe(drawn))

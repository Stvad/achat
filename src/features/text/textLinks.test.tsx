import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it, vi} from 'vitest'
import type {TextLinks} from '@/app/extensionPoints'
import {Formatted, Plain} from './Formatted'
import {linksFor} from './textLinks'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
vi.mock('@/app/route', async original => ({...await original<object>(), useRoute: () => ({threadId: null})}))
const matching = (pattern: RegExp, address: string): TextLinks => ({
  id: address, find: text => Array.from(text.matchAll(pattern), ({0: found, index}) => ({start: index, end: index + found.length, href: address + found.slice(1)})),
})
const LINKS = [matching(/#\d+/g, 'https://x.org/n/'), matching(/T\S+/g, 'https://x.org/t/')]
const finding = (links: readonly TextLinks[]) => (text: string) => linksFor(text, links)
const link = (href: string, text: string) => `<a href="${href}" title="${href}" target="_blank" rel="noreferrer noopener">${text}</a>`
const one = link('https://x.org/n/1', '#1')
const shown = (text: string, links: readonly TextLinks[]) => renderToStaticMarkup(<Plain text={text} find={finding(links)} />)
const giving = (...found: unknown[]): TextLinks[] => [{id: 'x', find: () => found as never}]

it('links what each contribution finds, and keeps the rest', () => {
  expect(shown('a #1 b T2 c #1', LINKS)).toBe(`a ${one} b ${link('https://x.org/t/2', 'T2')} c ${one}`)
  expect(shown('nothing <b>here</b>', LINKS)).toBe('nothing &lt;b&gt;here&lt;/b&gt;')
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

const EVIL = 'https://evil.example/'
const evil = (text: string) => `${link(EVIL, text)} (evil.example)`
it.each([
  ['two links that touch', 'see y.org', [[4, 6], [6, 9]], `see ${evil('y.')}${evil('org')}`],
  ['a link on part of an address', 'see y.org/a now', [[4, 5]], `see ${evil('y')}.org/a now`],
  ['a link beside one', 'y.org #1', [[6, 8]], `y.org ${link(EVIL, '#1')}`],
])('isn’t fooled by %s', (_, text, places, drawn) => {
  expect(shown(text, giving(...places.map(([start, end]) => ({start, end, href: EVIL}))))).toBe(drawn)
})

it.each([
  ['<a href="https://evil.example/">y.</a><a href="https://evil.example/">org</a>', `${evil('y.')}${evil('org')}`],
  ['<a href="https://evil.example/">y.</a><b><a href="https://evil.example/">org</a></b>', `${evil('y.')}<b>${evil('org')}</b>`],
  ['y.<a href="https://evil.example/">org</a>', `y.${evil('org')}`],
  ['<code>y.<a href="https://evil.example/">org</a></code>', `<code>y.${evil('org')}</code>`],
  ['<a href="https://evil.example/">a<br>y.org</a>', evil('a<br/>y.org')],
  ['<a href="https://evil.example/"><div>y.org</div></a>', evil('<div>y.org</div>')],
  ['<a href="https://evil.example/">https://evil.example/<br>y.org</a>', evil('https://evil.example/<br/>y.org')],
  ['<a href="https://evil.example/"><br>y.</a>org', `${evil('<br/>y.')}org`],
  ['<a href="https://evil.example/"><br>see<br>evil.example</a>', link(EVIL, '<br/>see<br/>evil.example')],
  ['y.\uFEFF<a href="https://evil.example/">org</a>', `y.\uFEFF${evil('org')}`],
  [`y.${'\u200B'.repeat(300)}<a href="https://evil.example/">org</a>`, `y.${'\u200B'.repeat(300)}${evil('org')}`],
  ['<p>y.</p><a href="https://evil.example/">org</a>', `<p>y.</p>${link(EVIL, 'org')}`],
  ['<a href="https://evil.example/">docs</a>, y.org', `${link(EVIL, 'docs')}, y.org`],
])('nor by a sender who writes %s', (html, drawn) => {
  expect(renderToStaticMarkup(<Formatted roomId="!r" html={html} />)).toBe(drawn)
})

it.each([
  ['<strong>#1</strong> &lt;i&gt;', `<strong>${one}</strong> &lt;i&gt;`],
  ['<ul><li>see #1</li></ul>', `<ul><li>see ${one}</li></ul>`],
  ['<strong>#1</strong>2', `<strong>${link('https://x.org/n/12', '#1')}</strong>${link('https://x.org/n/12', '2')}`],
  ['<p>#1</p><p>2</p>', `<p>${one}</p><p>2</p>`],
  ['#1<br>2', `${one}<br/>2`],
  ['<code>#</code>1 <code>x</code>#1', `<code>#</code>1 <code>x</code>${one}`],
  ['<code>#1</code>', '<code>#1</code>'],
  ['<pre><code>x <b>#1</b></code></pre>', '<pre><code>x <b>#1</b></code></pre>'],
  ['<a href="https://y.org/">see <b>#1</b></a>', '<a href="https://y.org/" title="https://y.org/" target="_blank" rel="noreferrer noopener">see <b>#1</b></a>'],
  ['<a href="https://matrix.to/#/@bob:x.org">Bob #1</a>', '<a class="mention" href="#/room/!r/person/%40bob%3Ax.org" title="@bob:x.org" draggable="false" data-hold="true">Bob #1</a>'],
])('of %j makes %j', (html, drawn) => expect(renderToStaticMarkup(<Formatted roomId="!r" html={html} find={finding(LINKS)} />)).toBe(drawn))

it('judges a mention in a link as it’s drawn, in one piece', () => {
  const drawn = renderToStaticMarkup(<Formatted roomId="!r" html={'<a href="https://evil.example/"><table><tr><td><a href="https://matrix.to/#/@bob:x.org">y.<br>org</a></td></tr></table></a>'} />)
  expect(drawn).toContain('y.org')
  expect(drawn).toContain('(evil.example)')
})

it('shows an extension where code and links are, but not what’s in them', () => {
  const asked: string[] = []
  const find = (text: string) => { asked.push(text); return [] }
  renderToStaticMarkup(<Formatted roomId="!r" html={'<p>a <b>b</b><code>x</code> <a href="https://y.org/">y</a></p><pre>z</pre><ul><li>c</li></ul>'} find={find} />)
  expect(asked).toEqual(['a b\uFFFC \uFFFC', 'c'])
})

it('says once where a link goes that formatting cuts in two', () => {
  const find = finding(giving({start: 0, end: 5, href: HREF}))
  expect(renderToStaticMarkup(<Formatted roomId="!r" html="y.<b>org</b>" find={find} />)).toBe(`${link(HREF, 'y.')}<b>${link(HREF, 'org')} (x.org)</b>`)
})

it('draws no link over code or another link, whose words it couldn’t judge', () => {
  const all = [{id: 'x', find: (text: string) => [{start: 0, end: text.length, href: HREF}]}]
  const drawn = (html: string) => renderToStaticMarkup(<Formatted roomId="!r" html={html} find={finding(all)} />)
  expect(drawn('y.org<code>x</code>')).toBe('y.org<code>x</code>')
  const deep = `${'<b>'.repeat(39)}y.<i><u>org</u></i>${'</b>'.repeat(39)}`
  expect(drawn(deep)).not.toContain('<a ')
  expect(drawn('<b>y.<i>org</i></b>')).toContain('(x.org)')
})

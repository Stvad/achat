import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it, vi} from 'vitest'
import {Formatted} from './Formatted'
import {linkWords} from './textLinks'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}}), useFacet: () => []}))
const LINKS = [{pattern: /#(\d+)/g, address: 'https://x.org/n/'}, {pattern: /T-(\S+)/g, address: 'https://x.org/t/'}]
const words = (text: string) => linkWords(text, LINKS)
const link = (href: string, text: string) => `<a href="${href}" title="${href}" target="_blank" rel="noreferrer noopener">${text}</a>`
const one = link('https://x.org/n/1', '#1')

it('links what each contribution matches, and keeps the rest', () => {
  expect(renderToStaticMarkup(<>{words('a #1 b T-2 c #1')}</>)).toBe(`a ${one} b ${link('https://x.org/t/2', 'T-2')} c ${one}`)
  expect(words('nothing <b>here</b>')).toBe('nothing <b>here</b>')
  expect(renderToStaticMarkup(<>{words('T-../../"?x')}</>)).toBe(link('https://x.org/t/..%2F..%2F%22%3Fx', 'T-../../&quot;?x'))
})

it.each([
  ['<strong>#1</strong> &lt;i&gt;', `<strong>${one}</strong> &lt;i&gt;`],
  ['<ul><li>see #1</li></ul>', `<ul><li>see ${one}</li></ul>`],
  ['<code>#1</code>', '<code>#1</code>'],
  ['<pre><code>x <b>#1</b></code></pre>', '<pre><code>x <b>#1</b></code></pre>'],
  ['<a href="https://y.org/">see <b>#1</b></a>', '<a href="https://y.org/" title="https://y.org/" target="_blank" rel="noreferrer noopener">see <b>#1</b></a>'],
  ['<a href="https://matrix.to/#/@bob:x.org">Bob #1</a>', '<span class="mention" title="@bob:x.org">Bob #1</span>'],
])('of %j makes %j', (html, shown) => expect(renderToStaticMarkup(<Formatted html={html} words={words} />)).toBe(shown))

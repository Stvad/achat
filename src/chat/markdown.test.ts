import {describe, expect, it} from 'vitest'
import {mentionsIn, toHtml} from './markdown'

const ann = {userId: '@ann:x.org', text: '@Ann'}
const annLee = {userId: '@lee:x.org', text: '@Ann Lee'}
const pill = (id: string, text: string) => `<a href="https://matrix.to/#/${encodeURIComponent(id)}">${text}</a>`

describe('what someone typed, as HTML', () => {
  it.each([
    ['**bold** and *italic* and _this_', '<strong>bold</strong> and <em>italic</em> and <em>this</em>'],
    ['~~no~~ `a*b*c <i>`', '<del>no</del> <code>a*b*c &#60;i&#62;</code>'],
    ['**a *b* c**', '<strong>a <em>b</em> c</strong>'],
    ['- one\n- two', '<ul><li>one</li><li>two</li></ul>'],
    ['3. c\n4. d', '<ol start="3"><li>c</li><li>d</li></ol>'],
    ['to get:\n- *milk*\nthanks', 'to get:<ul><li><em>milk</em></li></ul>thanks'],
    ['> said\n> twice\n\nyes', '<blockquote>said<br>twice</blockquote>yes'],
    ['see [this](https://x.org/a_b_c?d=1&e=2)', 'see <a href="https://x.org/a_b_c?d=1&#38;e=2">this</a>'],
    ['```js\nif (a < b) *x*\n```\ndone', '<pre><code class="language-js">if (a &#60; b) *x*\n</code></pre>done'],
  ])('%j', (typed, html) => expect(toHtml(typed)).toBe(html))

  it.each([
    'plain', 'two\nlines', 'two\n\nparagraphs', '2*3*4 and snake_case_name', '*not closed', 'a * b * c', '1.5 or 2', '-5 degrees', '<b>typed</b> & so on',
    'https://x.org/_a_/*b*', '', '```', '**',
  ])('leaves %j as plain text', typed => expect(toHtml(typed)).toBeNull())

  it('never lets through HTML someone typed, or a link that runs script', () => {
    expect(toHtml('**<img src=x onerror=alert(1)>**')).toBe('<strong>&#60;img src=x onerror=alert(1)&#62;</strong>')
    expect(toHtml('[a](javascript:alert)')).toBeNull()
    expect(toHtml('[a"b](https://x.org/"onclick="x) *y*')).toBe('<a href="https://x.org/&#34;onclick=&#34;x">a&#34;b</a> <em>y</em>')
    expect(toHtml('\uE000\uE100 *x*')).toBe(' <em>x</em>'.trim())
  })
})

describe('mentions', () => {
  it('links the people meant, each to their own id', () => {
    expect(toHtml('hi @Ann, ask @Ann Lee', [ann, annLee])).toBe(`hi ${pill('@ann:x.org', '@Ann')}, ask ${pill('@lee:x.org', '@Ann Lee')}`)
    expect(toHtml('**@Ann**', [ann])).toBe(`<strong>${pill('@ann:x.org', '@Ann')}</strong>`)
  })

  it('forgets those whose words are gone or have become something else', () => {
    expect(mentionsIn('hi @Anna', [ann])).toEqual([])
    expect(mentionsIn('hi', [ann])).toEqual([])
    expect(mentionsIn('@Ann!', [ann])).toEqual([ann])
  })
})

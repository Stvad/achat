import {describe, expect, it} from 'vitest'
import {toHtml, toOutgoing} from './markdown'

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
    ['1. Mai: Fest\n2. Mai: Ruhe', '<ol><li>Mai: Fest</li><li>Mai: Ruhe</li></ol>'],
    ['*Plan*\n24. x\n26. y', '<em>Plan</em><br>24. x<br>26. y'],
    ['[see `x`](https://x.org)', '<a href="https://x.org">see <code>x</code></a>'],
    ['> said\n> twice\n\nyes', '<blockquote>said<br>twice</blockquote>yes'],
    ['see [this](https://x.org/a_b_c?d=1&e=2)', 'see <a href="https://x.org/a_b_c?d=1&#38;e=2">this</a>'],
    ['```js\nif (a < b) *x*\n```\ndone', '<pre><code class="language-js">if (a &#60; b) *x*\n</code></pre>done'],
    ['***both*** and [**this**](https://x.org/a_(b))', '<strong><em>both</em></strong> and <a href="https://x.org/a_(b)"><strong>this</strong></a>'],
    ['> said\nmy answer', '<blockquote>said</blockquote>my answer'],
    ['# Plan\nfirst *this*\n### Then', '<h1>Plan</h1>first <em>this</em><h3>Then</h3>'],
    ['before\n\n---\nafter', 'before<hr>after'],
    ['- a\n  - b\n    1. c\n    2. d\n- e', '<ul><li>a<ul><li>b<ol><li>c</li><li>d</li></ol></li></ul></li><li>e</li></ul>'],
    ['1. a\n\n   more\n\n2. b\n  - c\n\nend', '<ol><li><p>a</p><p>more</p></li><li>b<ul><li>c</li></ul></li></ol>end'],
    ['- > 18 years\n- < 18 years', '<ul><li>&#62; 18 years</li><li>&#60; 18 years</li></ul>'],
    ['- 05. 06. party\n- 2024. moved', '<ul><li>05. 06. party</li><li>2024. moved</li></ul>'],
    ['# deps\nfoo:\n  bar: 1', '<h1>deps</h1>foo:<br>\u00A0\u00A0bar: 1'],
    ['1. a\n2. b\n\n1. c\n2. d', '<ol><li>a</li><li>b</li></ol><ol><li>c</li><li>d</li></ol>'],
    ['1. a\n1. b\n   - x', '1. a<br>1. b<ul><li>x</li></ul>'],
    ['```md\n1. Do:\n   ```sh\n   ls\n   ```\n2. x\n```', '<pre><code class="language-md">1. Do:\n   ```sh\n   ls\n   ```\n2. x\n</code></pre>'],
    ['|a|\n|-|\n| `x \\| y` |', '<table><thead><tr><th>a</th></tr></thead><tbody><tr><td><code>x | y</code></td></tr></tbody></table>'],
    ['- a\n1. b', '<ul><li>a</li></ul><ol><li>b</li></ol>'],
    ['- a\n - b\n  c', '<ul><li>a</li><li>b<br>c</li></ul>'],
    [' - a\n - b\n- c', '<ul><li>a</li><li>b</li><li>c</li></ul>'],
    ['1. do\n   ```sh\n   a | b\n     c\n   ```\n2. done', '<ol><li>do<pre><code class="language-sh">a | b\n  c\n</code></pre></li><li>done</li></ol>'],
    ['````\n```\n````', '<pre><code>```\n</code></pre>'],
    ['so:\n| a | b |\n|---|:-:|\n| `x|y` | **1** |\n| 2 \\| 3 |\n| 4 | 5 | 6\nok', 'so:<table><thead><tr><th>a </th><th>b</th></tr></thead><tbody><tr><td><code>x|y</code> </td><td><strong>1</strong></td></tr><tr><td>2 | 3</td></tr><tr><td>4 </td><td>5 </td><td>6</td></tr></tbody></table>ok'],
  ])('%j', (typed, html) => expect(toHtml(typed)).toBe(html))

  it.each([
    'plain', 'two\nlines', 'two\n\nparagraphs', '2*3*4 and snake_case_name', '*not closed', 'a * b * c', '1.5 or 2', '-5 degrees', '24. December: dinner\n26. December: lunch', '3. bronze\n2. silver\n1. gold', '<b>typed</b> & so on',
    'https://x.org/_a_/*b*', '', '```', '**',
    'on:\n  push:\n    branches:\n      - main', '#12 is done', '#', '# ', '---', 'yes\n---', '---\nyes', '####### x', '    four spaces', '+1', 'this | that\nor | what', 'a | b\n--- | --- | ---', '¯\\_(ツ)_/¯', 'about ~5 to ~7', '[1]: see below', '&lt;',
  ])('leaves %j as plain text', typed => expect(toHtml(typed)).toBeNull())

  it('never lets through HTML someone typed, or a link that runs script', () => {
    expect(toHtml('**<img src=x onerror=alert(1)>**')).toBe('<strong>&#60;img src=x onerror=alert(1)&#62;</strong>')
    expect(toHtml('[a](javascript:alert)')).toBeNull()
    for (const end of ['\u2028', '\u2029', '\r']) expect(toHtml(`\`\`\`\nx\n\`\`\`${end}<img src=x>`)).toBe('<pre><code>x\n</code></pre>&#60;img src=x&#62;')
    expect(toHtml('[a"b](https://x.org/"onclick="x) *y*')).toBe('<a href="https://x.org/&#34;onclick=&#34;x">a&#34;b</a> <em>y</em>')
    for (const typed of ['[a](https://x.org/`b`)', 'https://x.org/`b`', 'https://x.org/[b](https://y.org)']) expect(toHtml(typed), typed).not.toMatch(/"[^">]*</)
    expect(toHtml('\uE000\uE100*x*')).toBe('<em>x</em>')
  })
})

it('leaves the marks when there are hundreds in one paragraph', () => {
  expect(toHtml('*a* '.repeat(200))).toContain('<em>')
  expect(toHtml('*a* '.repeat(201))).toBeNull()
})

it('takes no longer for something made to be slow', () => {
  const start = performance.now()
  for (const part of ['> ', '>', '- ', '*a ', '**a', '[a](https://x.org/(', '| ', '```\n', '  - a\n', '1. ', '`', '# ', '\n', ' ', '|-', '_a*b~~', '\n\n- a', '1. a\n\n', '\t']) for (const end of ['', 'b']) toHtml(`b${part.repeat(20_000 / part.length)}${end}`)
  expect(performance.now() - start).toBeLessThan(5000)
})

it('stays plain when there’s more to put aside than there’s room for', () => {
  expect(toHtml('`a` '.repeat(5888))).toContain('<code>a</code>')
  expect(toHtml('`a` '.repeat(5889))).toBeNull()
  expect(toHtml(`${'```\n```\n'.repeat(7997)}img src=x onerror=alert(1) \n---\nend`)).toBeNull()
})

describe('mentions', () => {
  it('links the people meant, each to their own id', () => {
    expect(toOutgoing({body: 'hi @Ann, ask @Ann Lee', mentions: [ann, annLee]}).formatted).toBe(`hi ${pill('@ann:x.org', '@Ann')}, ask ${pill('@lee:x.org', '@Ann Lee')}`)
    expect(toOutgoing({body: '**@Ann**', mentions: [ann]}).formatted).toBe(`<strong>${pill('@ann:x.org', '@Ann')}</strong>`)
  })

  it('forgets those whose words are gone or mean something else', () => {
    const mentioned = (body: string) => toOutgoing({body, mentions: [ann]}).mentions
    expect(mentioned('@Ann!')).toEqual([ann.userId])
    for (const body of ['hi', 'hi @Anna', '`@Ann`', '```\n@Ann\n```', 'https://x.org/@Ann', '[her page](https://x.org/@Ann)'])
      expect(mentioned(body), body).toEqual([])
    expect(toOutgoing({body: '[her page](https://x.org/@Ann)', mentions: [ann]}).formatted).toBe('<a href="https://x.org/@Ann">her page</a>')
  })
  it('means everyone by @room, except in code, addresses and what someone else said', () => {
    for (const body of ['@room', 'hey @room: dinner', '(@room)', '**@room**', '_@room_', 'well...@room', '> said\n@room yes', '@room.', 'x\n@room', '@room...dinner', '@room--dinner at 8'])
      expect(toOutgoing({body}).mentions_room, body).toBe(true)
    for (const body of ['room', '@rooms', '@room:x.org', '@room.com', 'me@room', '@@room', 'x.org/@room', '@room/x', '@room-x', '@room_x', '@room--bot:x.org', '@room__bot:x.org', '@Room', '`@room`', '```\n@room\n```', 'https://x.org/ @roomy', 'https://x.org/@room', '[@room](https://x.org)', '> @room dinner', '> a\n  > @room'])
      expect(toOutgoing({body}).mentions_room, body).toBe(false)
    expect(toOutgoing({body: '@room'}).formatted, 'other apps look for the word').toBeNull()
    expect(toOutgoing({body: '@room @Ann', mentions: [{userId: '@ann:x.org', text: '@room'}]}).mentions_room, 'someone with that name').toBe(false)
  })
})

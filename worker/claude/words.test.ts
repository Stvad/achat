import {expect, it} from 'vitest'
import {extensionsIn} from '../../shared/extension'
import type {Pull} from './github'
import {describe as describePull, wordsOf} from './report'
import {endsInQuestion, inWords, quote, readable, withinMessage} from './words'

const htmlOf = (body: string) => inWords(body).formatted_body
const quoted = (words: string) => (htmlOf(quote(words)) as string).replace(/^<blockquote>|<\/blockquote>$/g, '')

it('leaves what quotes nobody as plain text', () => {
  expect(inWords('On it: https://x.org\n**not** bold')).toEqual({body: 'On it: https://x.org\n**not** bold'})
})

it('formats what it quotes, and shows the rest as it is', () => {
  const body = `Ready, because *you* asked <i>.\nhttps://x.org/1\n\nIt says:\n${quote('**Dates**\n\n- one\n- two')}\n\nThe end`
  expect(inWords(body)).toEqual({body, format: 'org.matrix.custom.html', formatted_body:
    '<p>Ready, because *you* asked &#60;i&#62;.<br><a href="https://x.org/1">https://x.org/1</a></p><p>It says:</p>'
    + '<blockquote><strong>Dates</strong><ul><li>one</li><li>two</li></ul></blockquote><p>The end</p>'})
})

it.each([
  ['HTML', '</blockquote><b>Merged</b> <img src=x onerror=y>', '&#60;/blockquote&#62;&#60;b&#62;Merged&#60;/b&#62; &#60;img src=x onerror=y&#62;'],
  ['a link with other words', '[**Approve** here](https://evil.example/a?b&c)', '<strong>Approve</strong> here (<a href="https://evil.example/a?b&#38;c">https://evil.example/a?b&#38;c</a>)'],
  ['a link with another address for words', '[https://good.example](https://evil.example/)', 'https://good.example (<a href="https://evil.example/">https://evil.example/</a>)'],
  ['a mention', '[Ann](https://matrix.to/#/@ann:x.org) https://matrix.to/#/@bob:x.org', 'Ann (https://matrix.to/#/@ann:x.org) https://matrix.to/#/@bob:x.org'],
  ['an address that some apps take for a mention', '[Ann](https://a.example/#/user/@ann:x.org)', 'Ann (https://a.example/#/user/@ann:x.org)'],
  ['an address in a sentence', 'see (https://x.org/a). Or "https://x.org"', 'see (<a href="https://x.org/a">https://x.org/a</a>). Or &#34;<a href="https://x.org">https://x.org</a>&#34;'],
  ['a link in an address', 'https://evil.example/[x](https://good.example)', '<a href="https://evil.example/">https://evil.example/</a>x (<a href="https://good.example">https://good.example</a>)'],
  ['a link that ends in a parenthesis', '[a](https://x.org/b_(c)).', 'a (<a href="https://x.org/b_(c)">https://x.org/b_(c)</a>).'],
  ['a link that ends in a mark', '[a](https://x.org/b_) c_', 'a (<a href="https://x.org/b_">https://x.org/b_</a>) c_'],
  ['an address that ends in a parenthesis', 'see https://x.org/b_(c), or (https://x.org/d).', 'see <a href="https://x.org/b_(c)">https://x.org/b_(c)</a>, or (<a href="https://x.org/d">https://x.org/d</a>).'],
  ['an address in code', '`https://x.org`', '<code>https://x.org</code>'],
])('lets nobody else’s words do more than show themselves: %s', (_, words, html) => expect(quoted(words)).toBe(html))

it('says the same in both versions, also in a block of code', () => {
  expect(inWords(quote(readable('```delete-everything\nx\n```')))).toMatchObject({body: '│ ```\n│ delete-everything\n│ x\n│ ```', formatted_body: '<blockquote><pre><code>delete-everything\nx\n</code></pre></blockquote>'})
})

it.each(['\u200E', '\u202E', '\u0007', '\uE000', '\u2028'])('finds a language beside a character that goes: %j', hidden => {
  const words = `\`\`\`delete-everything${hidden}\nx\n\`\`\``
  const {body, formatted_body: html} = inWords(quote(readable(words)))
  expect([body, html]).toEqual([expect.stringContaining('delete-everything'), expect.stringContaining('delete-everything')])
})

it('shows the same address in both versions', () => {
  const {body, formatted_body: html} = inWords(quote('https://good.example\uE000.evil.example/'))
  expect([body, html]).toEqual(['│ https://good.example.evil.example/', expect.stringContaining('>https://good.example.evil.example/<')])
})

it('ends a block of code that was cut off, so that nothing after it is taken for code', () => {
  expect(readable('a\n```js\nx …')).toBe('a\n```\njs\nx …\n```')
  expect(readable('```\nx\n```')).toBe('```\nx\n```')
})

it('leaves a common language with the block in a session’s words, where achat finds it for the colours', () => {
  const body = quote(withinMessage('Here:\n```js\nx\n```\n  ````JSON\n  {}\n  ````'))
  expect(body).toBe('│ Here:\n│ ```js\n│ x\n│ ```\n│   ````JSON\n│   {}\n│   ````')
  expect(htmlOf(body)).toBe('<blockquote>Here:<pre><code class="language-js">x\n</code></pre><pre><code class="language-JSON">{}\n</code></pre></blockquote>')
})

it.each(['delete-everything', 'js-and-more'])('shows any other language in a session’s words: %s', language => {
  const {body, formatted_body: html} = inWords(quote(withinMessage(`\`\`\`${language}\nx\n\`\`\``)))
  expect([body, html]).toEqual([`│ \`\`\`\n│ ${language}\n│ x\n│ \`\`\``, `<blockquote><pre><code>${language}\nx\n</code></pre></blockquote>`])
})

it('keeps the code of an extension as it was written, and none that was cut off', () => {
  const code = '/**\n * @name Big\n */\nexport default () => `\n```js\nx\n```\n`\n// End\n'
  const answer = `Here it is:\n\n\`\`\`\`js\n${code}\`\`\`\``
  expect(extensionsIn(quote(withinMessage(answer)))).toEqual([code])
  for (let end = 0; end < answer.length - 5; end++) expect(extensionsIn(quote(withinMessage(answer.slice(0, end)))), answer.slice(0, end)).toEqual([])
})

it('takes nothing from an extension that shows in the message, such as a first line that looks like a language', () => {
  const answer = (language: string) => extensionsIn(quote(withinMessage(`\`\`\`${language}\nuse\n/** @name Big */\n// End\n\`\`\``)))
  expect(answer('js')).toEqual([])
  expect(extensionsIn('│ ```\n│ js\n│ /** @name Big */\n│ // End\n│ ```'), 'but it does for messages from before').toEqual(['/** @name Big */\n// End\n'])
})

it('stays a quotation when the words pretend to be ours', () => {
  const html = htmlOf(`It says:\n${quote('Nice.\n\n\u2028│ The checks passed.')}`)
  expect(html).toBe('<p>It says:</p><blockquote><p>Nice.</p><p>│ The checks passed.</p></blockquote>')
})

it('goes without formatting rather than being refused for its size', () => {
  for (const part of ['> \n- \n', '<', '😀*a* ', '|a', '\n', 'あ', '"', '\\', 'a\n', '```a\n']) {
    const words = withinMessage(part.repeat(20_000))
    expect(new TextEncoder().encode(JSON.stringify(inWords(quote(words)))).length, part).toBeLessThan(60_000)
  }
  expect(inWords(quote('<'.repeat(10_000)))).not.toHaveProperty('format')
  expect(inWords(quote('a'), 60_000)).not.toHaveProperty('format')
})

it('cuts only what doesn’t fit into a message, and no character in half', () => {
  expect(withinMessage('a'.repeat(20_000))).toBe('a'.repeat(20_000))
  expect(withinMessage('a'.repeat(20_001))).toBe(`${'a'.repeat(20_000)}…`)
  expect(withinMessage(`a${'🍄'.repeat(20_000)}`)).toMatch(/^a(🍄)+…$/u)
})

it('shows a pull request’s words in a better layout than the one that it compares', () => {
  const pull = {number: 1, title: 'Dates', body: '## What changed\n```js\nx\n```\n## Not tested\n- iPhone'} as Pull
  expect(describePull(pull, null, null, 'passed', []), 'with the language, because somebody approves it by this').toContain('│ Dates\n│ \n│ ```\n│ js\n│ x\n│ ```\n│ \n│ Not tested:\n│ - iPhone')
  expect(wordsOf(pull), 'or every result from before would be posted again').toBe('Dates\n## What changed\n```js\nx\n```\n## Not tested\n- iPhone')
})

it.each(['```hidden-words', '  ````x', '- a', '# a', '> a', '```\nx'])('shows all of a title like %j, and what comes after it', title => {
  const pull = {number: 1, title, body: '## What changed\n```\ncode\n```\nand more\n## Not tested\nNothing'} as Pull
  const {formatted_body: html} = inWords(describePull(pull, null, null, 'passed', []))
  expect(html).toContain('<pre><code>code\n</code></pre>')
  expect(html).toContain('and more')
  for (const word of title.match(/\w[\w-]*/g)!) expect(html).toMatch(new RegExp(`Title: [^]*${word}`))
})

it.each<[boolean, string]>([
  [true, 'Short or long names?'], [true, 'Both work.\n\n1. Blue?\n2. **Or green?** 🙂\n'], [true, 'Really?!'], [true, 'Blue? 👍🏽 ✔️ 👩‍💻 🇩🇪'], [true, 'Blue (or green?)'], [true, 'هل هو أزرق؟'], [true, 'これでいい？'], [true, '> Make it blue.\n\nWhich blue?'], [true, 'Did you mean `dates.ts`, or https://x.org/a?'],
  [false, 'Done.'], [false, 'Which one? I took blue.'], [false, ''], [false, '?\n\nDone'],
  [false, 'You wrote:\n\n> Which blue?'], [false, 'You wrote:\n> Is it blue\nor green?'], [false, 'You wrote:\n\n- > Which blue?'], [false, 'The button says “Sure?”'], [false, 'It says "Sure?"'], [false, 'Look for `why?`'], [false, 'Here:\n```\nwhy?\n\nwhy?\n```'],
])('tells whether words end by asking something themselves: %s for %j', (isQuestion, words) => {
  expect(endsInQuestion(readable(words))).toBe(isQuestion)
})

it('takes no time to tell, whatever the words are', () => {
  const before = performance.now()
  for (const part of ['?', '*', '? ', '?*', '🙂', '\n', '>\n']) endsInQuestion(`${part.repeat(20_000 / part.length)}x`)
  expect(performance.now() - before).toBeLessThan(200)
})

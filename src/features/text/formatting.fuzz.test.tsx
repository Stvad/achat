import fc from 'fast-check'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, vi} from 'vitest'
import {toOutgoing} from '../../../shared/markdown'
import {fuzz} from '@/fuzz.testing'
import {Formatted, isOnlyWords, mentionsOf} from './Formatted'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
const draw = (html: string) => new DOMParser().parseFromString(renderToStaticMarkup(<Formatted html={html} />), 'text/html').body

// HTML from strangers. What's drawn of it may contain only this, whatever they wrote.
const ALLOWED: Record<string, RegExp> = {
  'a.href': /^(https?:|mailto:)/, 'a.title': /^/, 'a.target': /^_blank$/, 'a.rel': /^noreferrer noopener$/,
  'span.class': /^(as-typed|mention|mention me)$/, 'span.title': /^@/, 'span.aria-hidden': /^true$/,
  'button.class': /^spoiler$/, 'button.aria-label': /^/, 'div.class': /^wide$/, 'ol.start': /^-?[\d.e+-]+$|Infinity/,
}
const TAGS = 'a b strong i em u del s sub sup code pre blockquote p ul ol li h1 h2 h3 h4 h5 h6 table thead tbody tr th td br hr div span button'.split(' ')
const checkSafe = (body: Element) => {
  for (const element of body.querySelectorAll('*')) {
    expect(TAGS).toContain(element.localName)
    for (const {name, value} of element.attributes) {
      const allowed = ALLOWED[`${element.localName}.${name}`]
      if (!allowed?.test(value)) throw new Error(`<${element.localName} ${name}="${value}"> was drawn`)
    }
  }
}

const url = fc.constantFrom('javascript:alert(1)', ' java\tscript:alert(1)', 'data:text/html,x', 'blob:https://x', 'vbscript:x', 'https://evil.example/', 'mailto:a@x.org', '//evil.example', '#', 'https://matrix.to/#/@bob:x.org', 'matrix:u/bob:x.org', 'https://a@b.example')
const attribute = fc.oneof(
  fc.tuple(fc.constantFrom('href', 'src', 'action', 'srcset', 'formaction', 'xlink:href', 'background'), url),
  fc.tuple(fc.constantFrom('onclick', 'onerror', 'style', 'class', 'id', 'start', 'data-mx-spoiler', 'data-plain-body', 'is', 'slot', 'dangerouslySetInnerHTML', 'ref', 'key'), fc.oneof(fc.constantFrom('x', '1e999', 'position:fixed'), fc.string({maxLength: 6}))),
).map(([name, value]) => ` ${name}="${value.replaceAll('"', '&quot;')}"`)
const tag = fc.constantFrom(...TAGS, 'script', 'style', 'svg', 'math', 'object', 'form', 'input', 'img', 'template', 'noscript', 'textarea', 'title', 'base', 'meta', 'link', 'mx-reply', 'x-y', 'foreignObject', 'mtext', 'plaintext', 'select', 'option', 'video')
// Left out: happy-dom can't put html, head or body into a table, and tries to load iframes
const {html: soup} = fc.letrec<{html: string; node: string}>(tie => ({
  html: fc.array(tie('node'), {maxLength: 5}).map(all => all.join('')),
  node: fc.oneof({depthSize: 'small'},
    fc.string({maxLength: 8}), fc.constantFrom('<!--', '-->', '<![CDATA[', ']]>', '</b>', '</p>', '</script>', '<', '&#x6A;', '&lt;script&gt;', '\0'),
    fc.tuple(tag, fc.array(attribute, {maxLength: 3}), tie('html'), fc.boolean()).map(([name, attributes, inside, closed]) => `<${name}${name === 'script' ? '' /* happy-dom reports each one it doesn't load */ : attributes.join('')}>${inside}${closed ? `</${name}>` : ''}`)),
}))

fuzz('draws nothing of a stranger’s HTML but harmless formatting', 400, fc.property(soup, html => {
  checkSafe(draw(html))
  for (const {userId, text} of mentionsOf(html)) expect([userId[0], text !== '']).toEqual(['@', true])
}))

fuzz('takes nothing for mere words that is drawn as more, such as a list, whatever strangers wrote', 400, fc.property(soup, html => {
  if (isOnlyWords(html)) expect(draw(html).querySelector('blockquote, div, h1, h2, h3, h4, h5, h6, hr, li, ol, p, pre, table, td, th, tr, ul')).toBeNull()
}))

// Links whose words are an address, disguised in ways that nobody would see.
const invisible = fc.constantFrom('', '', '', '\u200B', '\u200D', '\u2060', '\uFE0F', '\u00AD', '\u034F', '<!-- -->', '<b></b>', '<span></span>', '<style>x</style>', '<script>y</script>')
const wrap = fc.constantFrom<(text: string) => string>(text => text, text => `<b>${text}</b>`, text => `<span data-mx-spoiler>${text}</span>`, text => `&#${text.codePointAt(0)};`, text => text.toUpperCase(),
  text => (/[a-z]/.test(text) ? String.fromCodePoint(text.codePointAt(0)! + 0xFEE0) : text), text => (text === '.' ? '\uFF0E' : text), text => (text === '.' ? '\u3002' : text), text => (text === '.' ? '\u2024' : text))
const disguised = (address: string) => fc.tuple(...[...address].map(letter => fc.tuple(wrap, invisible).map(([how, after]) => how(letter) + after))).map(all => all.join(''))

fuzz('says where a link goes when its words are another address, however they are written', 300, fc.property(
  disguised('bank.example'), fc.constantFrom('', 'https://', 'Log in at ', 'evil.example ', 'evil.example@', 'https://evil.example@', '\u202E'), fc.constantFrom('', '/login', ' now', '!', '@evil.example'), (address, before, after) => {
    expect(draw(`<a href="https://evil.example/">${before}${address}${after}</a>`).textContent).toMatch(/ \(evil\.example\)$/)
  }))

fuzz('spells out an address with look-alike letters', 50, fc.property(fc.array(fc.constantFrom('b', 'n', '\u0430', '\u043E', '\u0435'), {minLength: 1, maxLength: 6}), letters => {
  const address = `${letters.join('')}\u0440.example`
  expect(draw(`<a href="https://${address}/">${address}</a>`).textContent).toMatch(/ \(xn--[\w-]+\.example\)$/)
}))

// What people type here, as others will see it.
const typedPiece = fc.oneof(
  {weight: 4, arbitrary: fc.constantFrom('WORD', 'X', '2', 'snake_CASE_name')}, {weight: 3, arbitrary: fc.constantFrom(' ', '\n', '\n\n')},
  fc.constantFrom('*', '**', '_', '__', '~~', '`', '```', '```js\n', '\n```\n', '> ', '- ', '1. ', '2) ', '24. ', '  - ', '   ', '# ', '### ', '---', '\n---\n', '| ', '|', '\n|---|---|\n', '***', '\\|', '[', ']', '(', ')', '[LINK](https://x.org/a_b)', 'https://x.org/_a_', '<b>', '</b>', '<img src=x>', '&lt;', '"', '\\', '@Ann', '@Ann Lee', '\uE000', '\uE100'),
  fc.string({unit: 'grapheme', maxLength: 3}),
)
const typed = fc.array(typedPiece, {maxLength: 14}).map(all => all.join(''))
const PEOPLE = [{userId: '@ann:x.org', text: '@Ann'}, {userId: '@lee:x.org', text: '@Ann Lee'}]

fuzz('keeps every word that was typed, makes no tags of them, and mentions only whom it shows', 500, fc.property(typed, body => {
  const {formatted, mentions, body: plain} = toOutgoing({body, mentions: PEOPLE})
  expect(plain).toBe(body)
  if (formatted === null) {
    expect(mentions).toEqual([])
    return
  }
  const drawn = draw(formatted)
  checkSafe(drawn)
  // The language of a block of code is kept, but not shown.
  const languages = [...formatted.matchAll(/<pre><code class="language-([\w+#-]+)"/g)].map(([, language]) => language).join('')
  const capitals = (text: string) => text.replace(/[^A-Z]/g, '').split('').sort().join('')
  expect(capitals(drawn.textContent + languages)).toBe(capitals(body))
  const pills = [...drawn.querySelectorAll('.mention')].map(pill => pill.getAttribute('title')!)
  expect(new Set(mentions)).toEqual(new Set(pills))
}))

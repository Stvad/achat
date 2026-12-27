import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it, vi} from 'vitest'
import {mentionedUser} from '@/chat/words'
import {Formatted, isOnlyWords, mentionsOf} from './Formatted'

const route = vi.hoisted(() => ({threadId: null as string | null}))
vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
vi.mock('@/app/route', async original => ({...await original<object>(), useRoute: () => route}))
const shown = (html: string) => renderToStaticMarkup(<Formatted roomId="!r" html={html} />)

it('keeps formatting, lists, code and links', () => {
  const same = '<strong>a</strong> <em>b</em><ul><li>one</li></ul><pre><code>x &lt; y\n</code></pre><blockquote>q</blockquote>'
  expect(shown(same)).toBe(same)
  expect(shown('<ol start="3"><li>c</li></ol>')).toBe('<ol start="3"><li>c</li></ol>')
  expect(shown('<a href="https://x.org/a">here</a>')).toBe('<a href="https://x.org/a" title="https://x.org/a" target="_blank" rel="noreferrer noopener">here</a>')
})

it.each([
  ['<img src="https://spy.example/x.png" onerror="alert(1)" alt="cat">', 'cat'],
  ['<script>alert(1)</script><style>*{display:none}</style>hi', 'hi'],
  ['<b onclick="alert(1)" style="position:fixed" class="bar" id="root">hi</b>', '<b>hi</b>'],
  ['<a href="javascript:alert(1)">hi</a>', 'hi'],
  ['<a href=" JaVaScRiPt:alert(1)">hi</a>', 'hi'],
  ['<a href="data:text/html,x">hi</a>', 'hi'],
  ['<form action="https://spy.example"><input value="x"><button>Send</button></form>', 'Send'],
  ['<iframe src="https://spy.example"></iframe><svg><a href="javascript:alert(1)">x</a></svg>ok', 'ok'],
  ['<mx-reply>what it answers</mx-reply>answer', 'answer'],
  ['<unknown>words</unknown>', 'words'],
])('makes %j harmless', (html, result) => expect(shown(html)).toBe(result))

it('knows whether it ends with words in a line, as the browser reads it', () => {
  for (const html of ['plain', '<b>a</b> &lt;p&gt; <br>b', '<a href="https://x.org">x</a>', '<mx-reply>q</mx-reply><unknown>a</unknown>']) expect(isOnlyWords(html), html).toBe(true)
  for (const html of ['<p>a</p>', 'a</p>', '<UL><li>a</UL>', 'a<hr/>', '<b>a<div\n>b</b>', '<table><tr><td>a']) expect(isOnlyWords(html), html).toBe(false)
})

it('survives nesting without end', () => {
  const deep = shown(`${'<div>'.repeat(300)}deep`)
  expect(deep).toContain('deep')
  expect(deep.match(/<div>/g)!.length).toBeLessThan(50)
})

it('says where a link really goes when its words claim something else', () => {
  expect(shown('<a href="https://evil.example/">bank.example</a>')).toMatch(/bank\.example<\/a> \(evil\.example\)$/)
  expect(shown('<a href="https://bank.example/login">https://bank.example</a>')).toMatch(/<\/a>$/)
  expect(shown('<a href="https://bank.example/a.html">see bank.example/a.html</a>')).toMatch(/<\/a>$/)
  for (const words of ['Log in at bank.example', 'bank.\u200Bexample', '\u202Eelpmaxe.knab', '<style>x</style>bank.example', '<img alt="bank.example">', 'bank.<b>example</b>', 'bank\u200D.example', 'bank\u034F.example', 'bank\u2024example', 'evil.example@bank.example', 'evil.example or bank.example', 'bank.example://evil.example'])
    expect(shown(`<a href="https://evil.example/">${words}</a>`), words).toContain('(evil.example)')
  expect(shown('<a href="https://gro.knab.example/">\u202Egro.knab.example</a>'), 'which reads elpmaxe.bank.org').toContain('(gro.knab.example)')
})

it('says where a link goes when something else looks like the dot in another address, or stands beside it', () => {
  for (const words of ['bank\uA4F8example', 'bank\u06D4example', 'bank\u0660example', 'bank\u{1D16D}example', 'bank\u0335.example', 'bank.\u200Aexample', 'https://10.0.0.1/'])
    expect(shown(`<a href="https://evil.example/">${words}</a>`), words).toContain('(evil.example)')
})

it('says where a link goes when its own address reads as another one from right to left', () => {
  expect(shown('<a href="https://elpmaxe.knab/">\u202Eelpmaxe.knab</a>')).toMatch(/ \(elpmaxe\.knab\)$/)
})

it('adds nothing to a size or a sum', () => {
  for (const words of ['1920\u00D71080', '10\u00F72', 'x\u2264y'])
    expect(shown(`<a href="https://x.org/">${words}</a>`), words).toMatch(/<\/a>$/)
})

it('adds nothing to an address at the end of a sentence', () => {
  expect(shown('see <a href="https://x.org/">https://x.org</a>.')).toMatch(/https:\/\/x\.org<\/a>\.$/)
  expect(shown('(<a href="https://x.org/">x.org</a>)!')).toMatch(/x\.org<\/a>\)!$/)
})

it('spells out an address in letters that look like others', () => {
  expect(shown('<a href="https://b\u0430nk.example/">b\u0430nk.example</a>')).toMatch(/\(xn--[\w-]+\.example\)$/)
})

it('shows people as people, and me differently', () => {
  expect(shown('<a href="https://matrix.to/#/%40bob%3Ax.org">Bob</a>')).toBe('<a class="mention" href="#/room/!r/person/%40bob%3Ax.org" title="@bob:x.org" draggable="false" data-hold="true">Bob</a>')
  expect(shown('<a href="matrix:u/me:x.org">@Me</a>')).toContain('<a class="mention me" href="#/room/!r/person/%40me%3Ax.org"')
  expect(mentionedUser('https://matrix.to/#/!room:x.org')).toBeNull()
  expect(mentionedUser('https://matrix.to/#/%E0%A4%A')).toBeNull()
  expect(mentionsOf('<a href="matrix:u/bob:x.org" data-bare-user-id="">@bob:x.org</a>'), 'an id written out mentions nobody').toEqual([])
  expect(mentionsOf('hi <a href="matrix:u/bob:x.org">@Bob</a> <a href="https://x.org">x</a>')).toEqual([{userId: '@bob:x.org', text: '@Bob'}])
})

it('takes only what looks like an id for a person, because their page shows it', () => {
  const link = (id: string) => `https://matrix.to/#/${encodeURIComponent(id)}`
  for (const id of ['@', '@bob', '@bob:', '@:x.org', '@Your session has expired: go to x.org', '@a\nb:x.org', '@bob\u202E:x.org', '@bob:x.org\u200B', '@bob\u2800:x.org', '@bob:x\u3164.org', `@${'b'.repeat(300)}:x.org`])
    expect(mentionedUser(link(id)), id).toBeNull()
  for (const id of ['@bob:x.org', '@b=2f/ob+1.2_3-x:x.org:8448', '@Bob:[::1]', '@jürgen:x.org']) expect(mentionedUser(link(id)), id).toBe(id)
})

it('opens the person who’s mentioned over the thread that’s open', () => {
  route.threadId = '$t'
  expect(shown('<a href="https://matrix.to/#/%40bob%3Ax.org">Bob</a>')).toContain('href="#/room/!r/thread/%24t/person/%40bob%3Ax.org"')
  route.threadId = null
})

it('draws no mention in a link, where it would look like a button', () => {
  const [outer, inner] = [document.createElement('a'), document.createElement('a')]
  outer.href = 'https://x.org/a'
  inner.href = 'https://matrix.to/#/@me:x.org'
  inner.append('Me')
  outer.append(inner)
  // As browsers read it with a table between them. The parser here takes the links apart.
  vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementationOnce(() => {
    const page = document.implementation.createHTMLDocument('')
    page.body.append(outer)
    return page
  })
  const link = (inside: string) => `<a href="https://x.org/a" title="https://x.org/a" target="_blank" rel="noreferrer noopener">${inside}</a>`
  expect(shown('nested')).toBe(link('Me'))
  expect(renderToStaticMarkup(<Formatted roomId="!r" html={'<a href="https://x.org/a"><span data-mx-room-mention>@room</span></a>'} isLoud />)).toBe(link('@room'))
})

it('shows @room as a mention to those it told', () => {
  const marked = '<span data-mx-room-mention>@room</span>'
  const told = (html: string) => renderToStaticMarkup(<Formatted roomId="!r" html={html} isLoud />)
  expect(told(`hi ${marked}`)).toBe('hi <span class="mention me">@room</span>')
  expect(shown(`hi ${marked}`), 'from who may not, it’s a word').toBe('hi @room')
  expect(told(`<blockquote>${marked}</blockquote>`), 'nor does a quote tell anyone').toBe('<blockquote>@room</blockquote>')
})

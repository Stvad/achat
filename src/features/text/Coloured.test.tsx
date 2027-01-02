import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {codeColoursFacet, type CodeColours, type CodePart} from '@/app/extensionPoints'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {inWords, quote, withinMessage} from '../../../worker/claude/words'
import {MOST} from './Coloured'
import {Formatted} from './Formatted'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const draw = async (html: string, ...finds: CodeColours['find'][]) => {
  const runtime = resolveFacetRuntimeSync(finds.map((find, i) => codeColoursFacet.of({id: `${i}`, find})))
  await act(async () => root.render(<AppProvider chat={standIn({people: {me: '@me:x'}})} runtime={runtime}><Formatted roomId="!r" html={html} /></AppProvider>))
  return page.innerHTML
}
const block = (code: string, name = 'language-js') => `<pre><code class="${name}">${code}</code></pre>`
const says = (...parts: [number, number, CodePart['colour']][]) => vi.fn(async () => parts.map(([start, end, colour]) => ({start, end, colour})))

it('colours a block of code that says its language, and keeps every character', async () => {
  const find = says([0, 1, 'number'], [4, 5, 'string'])
  expect(await draw(block('1 &lt; 2\n', 'x language-JS'), find)).toBe('<pre><code><span class="code-number">1</span> &lt; <span class="code-string">2</span>\n</code></pre>')
  expect(find).toHaveBeenCalledWith('1 < 2\n', 'js')
})

it('colours the code in what Claude quotes from a session, as the Worker writes it', async () => {
  const find = says([0, 1, 'number'])
  const html = inWords(quote(withinMessage('Here:\n```js\n1 < 2\n```'))).formatted_body as string
  expect(await draw(html, find)).toBe('<blockquote>Here:<pre><code><span class="code-number">1</span> &lt; 2\n</code></pre></blockquote>')
  expect(find).toHaveBeenCalledWith('1 < 2\n', 'js')
})

it.each([
  ['a block without a language', '<pre><code>1</code></pre>'],
  ['code in a line', '<code class="language-js">1</code>'],
  ['code with more than words in it', block('<b>1</b>')],
])('leaves %s as it is', async (_, html) => {
  const find = says([0, 1, 'number'])
  expect(await draw(html, find)).toBe(html.replace(/ class="[^"]*"/, ''))
  expect(find).not.toHaveBeenCalled()
})

it('leaves out what can’t be: outside of the code, over another, or no whole number', async () => {
  expect(await draw(block('123'), says([1, 2, 'number'], [0, 2, 'string'], [1, 3, 'name'], [2, 9, 'type'], [2.5, 3, 'type'], [2, 2, 'type'], [-1, 1, 'type'])))
    .toBe('<pre><code><span class="code-string">12</span>3</code></pre>')
})

it('never cuts an emoji in two', async () => {
  expect(await draw(block('a\u{1F389}b'), says([0, 2, 'number'], [2, 4, 'string'], [3, 4, 'name']))).toBe('<pre><code>a\u{1F389}<span class="code-name">b</span></code></pre>')
})

it('colours only so many stretches, and keeps the words after them', async () => {
  const code = '1 '.repeat(MOST + 5)
  await draw(block(code), says(...Array.from({length: MOST + 5}, (_, i): [number, number, 'number'] => [i * 2, i * 2 + 1, 'number'])))
  expect(page.querySelectorAll('span')).toHaveLength(MOST)
  expect(page.textContent).toBe(code)
})

it('asks the last one first, and goes on if it has nothing or fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const first = says([0, 1, 'number'])
  expect(await draw(block('1'), first, says([0, 1, 'name']))).toContain('code-name')
  expect(first).not.toHaveBeenCalled()
  expect(await draw(block('1'), first, async () => { throw new Error('broken') }, says())).toContain('code-number')
})

it('never puts the colours of the code before on what it was changed to', async () => {
  let answer: (parts: readonly CodePart[]) => void
  const find = vi.fn<CodeColours['find']>().mockResolvedValueOnce([{start: 0, end: 1, colour: 'number'}]).mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
  const runtime = resolveFacetRuntimeSync([codeColoursFacet.of({id: 'x', find})])
  const show = (html: string) => act(async () => root.render(<AppProvider chat={standIn({people: {me: '@me:x'}})} runtime={runtime}><Formatted roomId="!r" html={html} /></AppProvider>))
  await show(block('1'))
  expect(page.innerHTML).toContain('code-number')
  await show(block('a'))
  expect(page.innerHTML).toBe('<pre><code>a</code></pre>')
  await act(async () => answer!([{start: 0, end: 1, colour: 'name'}]))
  expect(page.innerHTML).toContain('<span class="code-name">a</span>')
})

it('takes no answer that comes after that for newer code, or for another language', async () => {
  const answers: ((parts: readonly CodePart[]) => void)[] = []
  const runtime = resolveFacetRuntimeSync([codeColoursFacet.of({id: 'x', find: () => new Promise(resolve => { answers.push(resolve) })})])
  const show = (html: string) => act(async () => root.render(<AppProvider chat={standIn({people: {me: '@me:x'}})} runtime={runtime}><Formatted roomId="!r" html={html} /></AppProvider>))
  await show(block('1'))
  await show(block('2'))
  await act(async () => answers[1]([{start: 0, end: 1, colour: 'number'}]))
  await act(async () => answers[0]([{start: 0, end: 1, colour: 'name'}]))
  expect(page.innerHTML).toContain('<span class="code-number">2</span>')
  await show(block('2', 'language-python'))
  expect(page.innerHTML).toBe('<pre><code>2</code></pre>')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Undrawn, wordsOf} from './Undrawn'

const message = (words: Partial<Message>) => ({id: '1', eventId: '$1', senderId: '@a', senderName: 'Ada', sentAt: 0, mine: false, kind: 'm.text', body: '', caption: null, content: {}, ...words}) as Message

it.each<[string, Partial<Message>, string]>([
  ['text as it was typed', {body: 'hello'}, 'hello'],
  ['formatted text as it shows, not as it was typed', {body: 'the **quick** _fox_', content: {html: 'the <strong>quick</strong> <em>fox</em>'}}, 'the quick fox'],
  ['no spoiler', {body: 'x ||the butler|| y', content: {html: 'x <span data-mx-spoiler>the butler</span> y'}}, 'x  y'],
  ['no fallback for an answer', {body: 'answer', content: {html: '<mx-reply>what it answers</mx-reply>answer'}}, 'answer'],
  ['a file’s name and caption', {kind: 'm.file', body: 'scan.pdf', caption: 'rhubarb recipe'}, 'scan.pdf rhubarb recipe'],
  ['a file’s name', {kind: 'm.file', body: 'scan.pdf'}, 'scan.pdf'],
  ['a picture’s caption, but not its name', {kind: 'm.image', body: 'photo.png', caption: 'the **lake**', content: {html: 'the <b>lake</b>'}}, 'the lake'],
  ['nothing about a picture without one', {kind: 'm.image', body: 'photo.png'}, ''],
])('has %s', (_, words, expected) => expect(wordsOf(message(words))).toBe(expected))

let root: Root
let page: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('ol'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

const chat = {subscribe: () => () => {}, version: () => 0} as unknown as ChatApi
const draw = (what: React.ReactNode) => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{what}</AppProvider>)

it('says who wrote it only where the row would', async () => {
  const all = [message({id: '1', body: 'one'}), message({id: '2', body: 'two'}), message({id: '3', body: 'three', mine: true, senderId: '@me', senderName: 'Me'})]
  await act(async () => draw(<Undrawn messages={all} onFound={() => {}} />))
  expect([...page.querySelectorAll('[data-undrawn]')].map(each => each.textContent)).toEqual(['Ada one', 'two', 'three'])
})

it('is out of sight before the browser would show it, and has the message drawn by then', async () => {
  const found = vi.fn()
  await act(async () => draw(<Undrawn messages={[message({body: 'one'})]} onFound={found} />))
  const words = page.querySelector<HTMLElement>('[data-undrawn]')!
  expect(words.getAttribute('hidden')).toBe('until-found')
  act(() => { words.dispatchEvent(new Event('beforematch', {bubbles: true})) })
  words.removeAttribute('hidden') // as the browser does next
  expect(words.style.display).toBe('none')
  expect(found).toHaveBeenCalledWith('$1')
})

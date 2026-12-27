import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, PlaceIn} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {beforeSendingFacet} from '@/app/extensionPoints'
import {Attach} from './Attach'
import {stagingOf} from './staging'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent, ariaLabel}) => [textContent, ariaLabel].includes(name))!
const status = () => page.querySelector('dialog [role=status]')?.textContent
const open = async ({refused = null, keeps = false, more = []}: {refused?: string | null; keeps?: boolean; more?: Parameters<typeof resolveFacetRuntimeSync>[0]} = {}) => {
  const send = vi.fn(() => new Promise<void>(() => {}))
  let found: (place: PlaceIn) => void = () => {}
  const look = () => new Promise<PlaceIn>(resolve => { found = resolve })
  const chat = {
    subscribe: () => () => {}, version: () => 0, threads: {here: null}, roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []}, drafts: createDevice().reopen(),
    attachments: {refusal: async () => refused, send, location: {look, isKept: async () => keeps}},
  } as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(more)}><Attach roomId="!r" /></AppProvider>))
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'a.mp4')]))
  return {chat, send, found: (place: PlaceIn) => act(async () => found(place))}
}

it('says that a caption goes as typed where an extension would change a message', async () => {
  const says = () => page.textContent.includes('This goes as you typed it')
  const {chat} = await open({more: beforeSendingFacet.of({id: 'arrows', words: typed => typed.replace('->', '→')})})
  const caption = (words: string) => act(async () => stagingOf(chat).setCaption('!r', words))
  await caption('the lake')
  expect(says()).toBe(false)
  await caption('to -> the lake')
  expect(says()).toBe(true)
})

it('says that it’s checking only once that takes a while, and until it’s done', async () => {
  const {found} = await open()
  await pass(400)
  expect(status()).toBeUndefined()
  await pass(200)
  expect(status()).toBe('Checking…')
  await found('none')
  expect(status()).toBeUndefined()
})

it.each(['the button', 'Escape'])('can be cancelled while it’s checking, also after Send (%s)', async how => {
  const {chat, send, found} = await open()
  await act(async () => button('Send').click())
  await pass(600)
  expect([status(), button('Sending…').disabled, button('Cancel').disabled]).toEqual(['Checking…', true, false])
  await act(async () => how === 'Escape' ? void page.querySelector('dialog')!.dispatchEvent(new Event('cancel', {cancelable: true})) : button('Cancel').click())
  await found('none')
  expect(send).not.toHaveBeenCalled()
  expect(stagingOf(chat).of('!r').items).toEqual([])
})

it('says nothing about checking, and can’t be cancelled, once the file goes out', async () => {
  const {chat, send} = await open({keeps: true})
  await pass(600)
  await act(async () => button('Send').click())
  expect(send).toHaveBeenCalled()
  expect([status(), button('Cancel').disabled]).toEqual([undefined, true])
  await act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('cancel', {cancelable: true})))
  expect(stagingOf(chat).of('!r').items.length).toBe(1)
})

it('says at once that a file is too large, and nothing about keeping it', async () => {
  const {chat} = await open({refused: 'a.mp4 is too large.'})
  expect([...page.querySelectorAll('[role=alert]')].map(({textContent}) => textContent)).toEqual(['a.mp4 is too large.'])
  await act(async () => void stagingOf(chat).add('!r', [Object.defineProperty(new File(['x'], 'b.mp4'), 'size', {value: 200_000_000})]))
  expect(page.textContent).not.toContain('kept on this device')
})

it('Enter sends, but not while it’s still held from before, nor the one that ends composing a word, which Safari says only by its code', async () => {
  const {send} = await open({keeps: true})
  const press = (more: KeyboardEventInit) => act(async () => void page.querySelector('dialog textarea')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...more})))
  await press({keyCode: 229})
  await press({repeat: true})
  expect(send).not.toHaveBeenCalled()
  await press({})
  expect(send).toHaveBeenCalled()
})

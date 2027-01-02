import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {useRoute} from '@/app/route'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from '.'
import {pictureId, Viewer} from './Viewer'

const picture = (id: string, body: string, over: Partial<Message>) => ({id, body, roomId: '!r:x', kind: 'm.image', senderName: 'Bea', sentAt: 0, caption: null, trustIssue: null, eventId: null, transactionId: null, attachment: {filename: body}, content: {}, ...over}) as Message
const NOT_LOADED = 'This picture isn’t loaded'
let shown: Message[]
let changed: () => void
let version = 0
let page: HTMLElement
let root: Root
const chat = standIn({
  subscribe: (listener: () => void) => { changed = listener; return () => {} }, version: () => version, messages: () => shown, attachments: {preview: async () => null, blur: () => null}, media: () => new Promise(() => {}),
})
const change = (messages: Message[]) => act(async () => {
  shown = messages
  version++
  changed()
})
const Shown = () => <Viewer roomId="!r:x" argument={useRoute().argument} onClose={() => {}} />
const open = async (id: string) => {
  location.hash = `#/room/!r%3Ax/photo/${encodeURIComponent(id)}`
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Shown /></AppProvider>))
}
const name = () => page.textContent
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('offers to forward the picture that’s open', async () => {
  shown = [picture('7', 'lake.jpg', {eventId: '$1'})]
  location.hash = '#/room/!r%3Ax/photo/%241'
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(mediaFeature)}><Shown /></AppProvider>))
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Forward')!.click())
  expect(decodeURIComponent(location.hash)).toBe('#/room/!r:x/forward/$1')
})

it('never shows another picture in place of one that wasn’t sent yet, which had its row before achat started again', async () => {
  const mine = picture('7', 'mine', {transactionId: 't1', senderName: 'You'})
  const theirs = picture('7', 'theirs', {eventId: '$theirs'})
  shown = [theirs]
  await open(pictureId(mine))
  expect(page.textContent).toContain(NOT_LOADED)
  await change([theirs, {...mine, id: '12'}])
  expect(name()).toContain('You')
})

it('shows a picture that was sent between the tap and the first look at it, and goes on with the same one', async () => {
  const mine = picture('7', 'mine', {transactionId: 't1', senderName: 'You'})
  const address = pictureId(mine)
  const sent = {...mine, eventId: '$mine'}
  shown = [sent]
  await open(address)
  expect(name()).toContain('You')
  shown = [mine]
  await open(address)
  const viewer = page.querySelector('.viewer')
  await change([picture('5', 'theirs', {eventId: '$theirs'}), sent])
  expect(name()).toContain('You')
  expect(page.querySelector('.viewer'), 'with its zoom and the keyboard’s place').toBe(viewer)
  expect(pictureId(sent), 'an address made from now on lasts longer').toBe('$mine')
})

it('doesn’t stay with the picture before when the address names one that isn’t loaded', async () => {
  shown = [picture('7', 'mine', {eventId: '$mine'})]
  await open('$mine')
  expect(page.textContent).not.toContain(NOT_LOADED)
  await act(async () => {
    location.hash = '#/room/!r%3Ax/photo/%24another'
    dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(page.textContent).toContain(NOT_LOADED)
})

it('shows no words of a picture that its sender hid', async () => {
  const hiding = (html: string) => picture('7', 'lake.jpg', {eventId: '$1', caption: 'who: the butler', content: {html} as Message['content']})
  shown = [hiding('who: <span data-mx-spoiler>the butler</span>')]
  vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:x', revokeObjectURL: () => {}}))
  vi.spyOn(chat, 'media').mockResolvedValue(new Blob(['x']))
  await open('$1')
  expect(name()).toContain('who: …')
  expect(page.querySelector('img')!.alt).toBe('who: …')
  await change([hiding('<span data-mx-spoiler>who: the butler</span>')])
  expect(name()).toContain('Hidden words')
  expect(page.querySelector('img')!.alt).toBe('lake.jpg')
})

const stage = () => page.querySelector<HTMLElement>('.stage')!
const pointer = (type: string, clientX: number, over: PointerEventInit = {}) => stage().dispatchEvent(new PointerEvent(type, {bubbles: true, button: 0, pointerId: 1, isPrimary: true, clientX, clientY: 0, ...over}))

it('covers a picture that its sender hid when someone swipes to it, and loads it only after a tap', async () => {
  const hidden = picture('8', 'they-marry.jpg', {eventId: '$hidden', attachment: {filename: 'they-marry.jpg', spoiler: 'the end of the film'} as Message['attachment']})
  shown = [picture('7', 'lake.jpg', {eventId: '$1'}), hidden, picture('9', 'boat.jpg', {eventId: '$3'})]
  vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:x', revokeObjectURL: () => {}}))
  const loads = [vi.spyOn(chat, 'media').mockResolvedValue(new Blob(['x'])), vi.spyOn(chat.attachments, 'preview').mockResolvedValue(null)]
  const asked = () => loads.flatMap(load => load.mock.calls.map(([{attachment}]) => attachment!.filename))
  const at = () => decodeURIComponent(location.hash.split('/').at(-1)!)
  const swipe = (by: number) => act(async () => {
    pointer('pointerdown', 200)
    pointer('pointerup', 200 + by)
    stage().dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1})) // a mouse that was dragged clicks, too
  })
  await open('$1')
  HTMLElement.prototype.setPointerCapture ??= () => {}
  await act(async () => { pointer('pointerdown', 200); pointer('pointerup', 80) })
  expect(at()).toBe('$hidden')
  expect(page.querySelector('img')).toBeNull()
  expect(page.innerHTML).not.toContain('they-marry')
  expect(stage().getAttribute('aria-label')).toBe('Show the hidden photo: the end of the film')
  expect(asked()).not.toContain('they-marry.jpg')
  await swipe(-120)
  expect(at()).toBe('$3')
  await act(async () => dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft'})))
  expect(at()).toBe('$hidden')
  expect(asked(), 'swiping over it is no tap').not.toContain('they-marry.jpg')
  const second = {pointerId: 2, isPrimary: false}
  await act(async () => { pointer('pointerdown', 100); pointer('pointerdown', 260, second); pointer('pointerup', 100); pointer('pointerup', 260, second) })
  await act(async () => { pointer('pointerdown', 200, {button: 2}); pointer('pointerup', 80, {button: 2}) })
  expect(at(), 'neither two fingers nor the other button swipe').toBe('$hidden')
  await swipe(30)
  expect(asked(), 'nor does a short drag count as a tap').not.toContain('they-marry.jpg')
  await act(async () => stage().click()) // as a key does, without a pointer
  expect(page.querySelector('img')!.alt).toBe('they-marry.jpg')
})

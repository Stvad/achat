import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {useRoute} from '@/app/route'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {pictureId, Viewer} from './Viewer'

const picture = (id: string, body: string, over: Partial<Message>) => ({id, body, roomId: '!r:x', kind: 'm.image', senderName: 'Bea', sentAt: 0, caption: null, trustIssue: null, eventId: null, transactionId: null, attachment: {filename: body}, content: {}, ...over}) as Message
let shown: Message[]
let changed: () => void
let version = 0
let page: HTMLElement
let root: Root
const chat = {
  subscribe: (listener: () => void) => { changed = listener; return () => {} }, version: () => version, messages: () => shown, threads: {here: null},
  attachments: {preview: async () => null}, media: () => new Promise(() => {}),
} as unknown as ChatApi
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

it('never shows another picture in place of one that wasn’t sent yet, which had its row before achat started again', async () => {
  const mine = picture('7', 'mine', {transactionId: 't1', senderName: 'You'})
  const theirs = picture('7', 'theirs', {eventId: '$theirs'})
  shown = [theirs]
  await open(pictureId(mine))
  expect(page.textContent).toContain('This picture isn’t loaded')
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
  expect(page.textContent).not.toContain('isn’t loaded')
  await act(async () => {
    location.hash = '#/room/!r%3Ax/photo/%24another'
    dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(page.textContent).toContain('This picture isn’t loaded')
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

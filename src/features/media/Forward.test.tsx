import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {canForward, Forward} from './Forward'
import {stagingOf} from './staging'

const picture = {id: '1', eventId: '$1', roomId: 'a', kind: 'm.image', caption: 'their words', attachment: {filename: 'lake.jpg'}} as Message
const FROM = '#/room/a/forward/%241'
let shown: Message[]
let changed: () => void
let version: number
let media: PromiseWithResolvers<Blob>
let chat: ChatApi
let root: Root
let page: HTMLElement

const change = (messages: Message[]) => act(async () => {
  shown = messages
  version++
  changed()
})
const pickB = () => act(async () => [...page.querySelectorAll<HTMLButtonElement>('.pick')].find(({textContent}) => textContent!.includes('Room b'))!.click())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  media = Promise.withResolvers()
  shown = [picture]
  version = 0
  chat = {
    subscribe: (listener: () => void) => { changed = listener; return () => {} }, version: () => version, ready: () => true, messages: () => shown, media: () => media.promise,
    rooms: () => ['a', 'b'].map(id => ({id, name: `Room ${id}`, encrypted: true, invited: false, preview: '', lastActivity: 0}) as RoomSummary),
    attachments: {refusal: async () => null, location: {look: async () => 'none'}, send: vi.fn()},
    drafts: createDevice().reopen(),
  } as unknown as ChatApi
  location.hash = FROM
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Forward roomId="a" argument="$1" /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

it('puts the picture in the conversation picked, without the sender’s words, and sends nothing', async () => {
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  const {items: [{file}], caption} = stagingOf(chat).of('b')
  expect([file.name, file.type, file.size, caption]).toEqual(['lake.jpg', 'image/jpeg', 1, ''])
  expect(location.hash).toBe('#/room/b')
  expect(chat.attachments.send).not.toHaveBeenCalled()
})

it('does nothing more once someone left while it was loading', async () => {
  await pickB()
  await act(async () => root.render(null))
  await act(async () => media.resolve(new Blob(['x'])))
  expect(stagingOf(chat).of('b').items).toEqual([])
  expect(location.hash).toBe(FROM)
})

it('doesn’t pass on what was deleted while it was loading', async () => {
  await pickB()
  await change([])
  await act(async () => media.resolve(new Blob(['x'])))
  expect(stagingOf(chat).of('b').items).toEqual([])
  expect(location.hash).toBe(FROM)
})

it.each([
  ['a document', 'm.file', 'application/pdf', 'application/pdf'],
  ['a picture without a type', 'm.image', null, 'image/jpeg'],
  ['a picture with a common wrong type', 'm.image', 'image/jpg', 'image/jpeg'],
  ['a picture said to be unknown', 'm.image', 'application/octet-stream', 'image/jpeg'],
  ['a video without a type', 'm.video', null, 'video/mp4'],
  ['a video said to be a sound', 'm.video', 'audio/mpeg', 'video/mp4'],
  ['a video that could run script', 'm.video', 'video/svg+xml', 'application/octet-stream'],
  ['a picture that could run script', 'm.image', 'image/svg+xml', 'application/octet-stream'],
])('says what it is, for %s', async (_, kind, mime, expected) => {
  await change([{...picture, kind, attachment: {...picture.attachment!, mime}}])
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'application/octet-stream'}))) // as chat.media gives these
  expect(stagingOf(chat).of('b').items[0].file.type).toBe(expected)
})

it('says why it failed, and lets you pick again', async () => {
  await pickB()
  await act(async () => media.reject(new Error('You’re offline.')))
  expect(page.querySelector('[role=alert]')!.textContent).toBe('You’re offline.')
  expect(page.querySelectorAll('.pick').length).toBe(2)
  expect(location.hash).toBe(FROM)
})

it('is offered for pictures, videos and files that have been sent', () => {
  const offered = (more: Partial<Message>) => canForward({...picture, ...more})
  expect([offered({}), offered({kind: 'm.video'}), offered({kind: 'm.file'})]).toEqual([true, true, true])
  expect([offered({eventId: null}), offered({kind: 'm.audio'}), offered({kind: 'm.sticker'}), offered({kind: 'm.text', attachment: null})]).toEqual([false, false, false, false])
})

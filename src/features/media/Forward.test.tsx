import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {canForward, Forward} from './Forward'
import {stagingOf} from './staging'

const picture = {id: '1', eventId: '$1', roomId: 'a', kind: 'm.image', caption: 'their words', attachment: {filename: 'lake.jpg'}} as Message
const FROM = '#/room/a/forward/%241'
let media: PromiseWithResolvers<Blob>
let chat: ChatApi
let root: Root
let page: HTMLElement

const pickB = () => act(async () => [...page.querySelectorAll<HTMLButtonElement>('.pick')].find(({textContent}) => textContent!.includes('Room b'))!.click())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  media = Promise.withResolvers()
  chat = {
    subscribe: () => () => {}, version: () => 0, ready: () => true, messages: () => [picture], media: () => media.promise,
    rooms: () => ['a', 'b'].map(id => ({id, name: `Room ${id}`, encrypted: true, invited: false, preview: '', lastActivity: 0}) as RoomSummary),
    attachments: {location: {has: async () => false}, send: vi.fn()},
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
  expect([offered({eventId: null}), offered({kind: 'm.audio'}), offered({kind: 'm.text', attachment: null})]).toEqual([false, false, false])
})

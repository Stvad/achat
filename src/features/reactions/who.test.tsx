import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {reactionsFeature} from '.'

const inRoom = vi.fn(async () => [{id: '@a', name: 'Ada', me: true}, {id: '@b', name: 'Bea', me: false}])
const toggle = vi.fn(async () => {})
const chat = standIn({people: {inRoom}, reactions: {canReact: () => true, toggle}})
const message = {id: '1', roomId: '!r', reactions: [{key: '👏', count: 2, mine: true, by: ['@b', '@a']}]} as unknown as Message
const runtime = resolveFacetRuntimeSync(reactionsFeature)
const [{Component}] = runtime.read(messageExtrasFacet)

let page: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLElement.prototype.showPopover = () => {} // not in jsdom
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={message} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  inRoom.mockClear()
  vi.unstubAllGlobals()
})
const tip = () => page.querySelector('[role=tooltip]')?.textContent
const point = (what: string, pointerType: string) => act(async () => void page.querySelector('button')!.dispatchEvent(new PointerEvent(what, {bubbles: true, pointerType})))

it('says who a reaction is from while a mouse is over it', async () => {
  expect([tip(), inRoom.mock.calls.length]).toEqual([undefined, 0])
  await point('pointerover', 'mouse')
  expect(tip()).toBe('Bea, You')
  await point('pointerout', 'mouse')
  expect(tip()).toBeUndefined()
})

it('shows no ids while the names are on their way, but does when they can’t be had', async () => {
  const people = Promise.withResolvers<never>()
  inRoom.mockReturnValueOnce(people.promise)
  await point('pointerover', 'mouse')
  expect(tip()).toBeUndefined()
  await act(async () => people.reject(new Error('offline')))
  expect(tip()).toBe('@b, @a')
})

it('not for a finger, which can hold it', async () => {
  await point('pointerover', 'touch')
  expect(tip()).toBeUndefined()
})

it('also when the reaction before it is taken back, and this one comes to be under the mouse', async () => {
  const both = {...message, reactions: [{key: '🎉', count: 1, mine: true, by: ['@a']}, ...message.reactions]} as Message
  const show = (what: Message) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={what} /></AppProvider>))
  await show(both)
  await point('pointerover', 'mouse')
  expect(tip()).toBe('You')
  await show(message)
  // No browser says that the mouse left what isn't there any more. Chromium says that it came from what that was in.
  await act(async () => void page.querySelector('button')!.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType: 'mouse', relatedTarget: page.querySelector('.reactions')})))
  expect(tip()).toBe('Bea, You')
})

it('and a press on it adds yours or takes it back', async () => {
  await act(async () => page.querySelector<HTMLElement>('.chip')!.click())
  expect(toggle).toHaveBeenCalledExactlyOnceWith(message, '👏')
})

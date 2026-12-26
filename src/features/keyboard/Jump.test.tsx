import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Jump} from './Jump'

const chat = {
  subscribe: () => () => {}, version: () => 0, rooms: () => [], people: {find: async () => []}, joining: {addressIn: () => null},
} as unknown as ChatApi
/** As the search for messages: until it knows more, it shows what it found for the words before. */
const section = (busy: boolean) => searchSectionsFacet.of({id: 'found', Component: () => <section aria-busy={busy}><ul><li><a href="#/room/found">Found</a></li></ul></section>})

let root: Root
const close = vi.fn()
const open = async (busy: boolean) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([section(busy)])}><Jump close={close} /></AppProvider>))
  const box = document.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'words')
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
  expect(document.querySelector('a')).not.toBeNull()
  await act(async () => box.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  close.mockClear()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('Enter goes to the first result', async () => {
  await open(false)
  expect(close).toHaveBeenCalled()
})

it('Enter doesn’t go to a result for the words before', async () => {
  await open(true)
  expect(close).not.toHaveBeenCalled()
})

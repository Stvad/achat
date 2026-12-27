import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {BackToRooms} from './BackToRooms'
import {AppProvider} from './context'
import {backSignsFacet, type BackSign} from './extensionPoints'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

const show = async (...signs: ReturnType<BackSign['sign']>[]) => {
  const chat = {subscribe: () => () => {}, version: () => 0, drafts: createDevice().reopen()} as unknown as ChatApi
  const page = document.createElement('div')
  const root = createRoot(page)
  const runtime = resolveFacetRuntimeSync(signs.map((sign, i) => backSignsFacet.of({id: `${i}`, sign: () => sign})))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><BackToRooms roomId="!r" /></AppProvider>))
  const link = page.querySelector('a')!
  const said = [link.textContent, link.getAttribute('aria-label')]
  await act(async () => root.unmount())
  return said
}

it('is only the way back when nothing is to be said', async () => {
  expect(await show()).toEqual(['‹', 'Back to rooms'])
  expect(await show(null)).toEqual(['‹', 'Back to rooms'])
})

it('says beside it what waits, to a screen reader too', async () => {
  expect(await show({text: '3', label: '3 unread in other chats'})).toEqual(['‹3', 'Back to rooms, 3 unread in other chats'])
})

it('shows the last that has something to say', async () => {
  expect((await show({text: '3', label: 'three'}, {text: '@', label: 'a mention'}, null))[0]).toBe('‹@')
})

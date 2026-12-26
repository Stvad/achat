import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {RoomList} from './RoomList'

const room = (name: string, lastActivity: number) => ({id: `!${name}:x`, name, lastActivity, unread: 0, mentions: 0, preview: ''}) as RoomSummary

it('leaves the rows where they are during a tap, and moves them after it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let rooms = [room('Attic', 3), room('Books', 2), room('Cellar', 1)]
  let version = 0
  let changed = () => {}
  const chat = {
    subscribe: (listener: () => void) => { changed = listener; return () => {} },
    version: () => version, rooms: () => rooms, drafts: createDevice().reopen(),
  } as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><RoomList selected={null} /></AppProvider>))
  const names = () => [...page.querySelectorAll('.room-name')].map(name => name.textContent)
  const books = page.querySelectorAll('a')[1]

  await act(async () => void books.dispatchEvent(new Event('pointerdown', {bubbles: true})))
  await act(async () => {
    rooms = [room('Attic', 3), room('Books', 2), room('Cellar', 4)]
    version++
    changed()
  })
  expect(names()).toEqual(['Attic', 'Books', 'Cellar'])
  await act(async () => void books.dispatchEvent(new Event('pointercancel', {bubbles: true})))
  expect(names()).toEqual(['Cellar', 'Attic', 'Books'])
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

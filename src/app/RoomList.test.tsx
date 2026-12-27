import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {RoomList} from './RoomList'
import {RoomPicker} from './RoomPicker'

const room = (name: string, lastActivity: number) => ({id: `!${name}:x`, name, lastActivity, unread: 0, mentions: 0, preview: ''}) as RoomSummary

it.each([
  ['the list', <RoomList selected={null} />],
  ['choosing where something goes', <RoomPicker onPick={() => {}} />],
])('leaves the rows where they are during a tap, and moves them after it, in %s', async (_, list) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let rooms = [room('Attic', 3), room('Books', 2), room('Cellar', 1)]
  let version = 0
  let changed = () => {}
  const chat = {
    subscribe: (listener: () => void) => { changed = listener; return () => {} },
    version: () => version, ready: () => true, rooms: () => rooms, outbox: {failed: () => []}, drafts: createDevice().reopen(),
  } as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{list}</AppProvider>))
  const names = () => [...page.querySelectorAll('.room-name')].map(name => name.textContent)
  const books = page.querySelectorAll('.room-name')[1]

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

it('says that something wasn’t sent, and what waits only once that takes a while', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const rooms = [{...room('Attic', 3), preview: 'You: see you', unsent: 'waits'}, {...room('Books', 2), preview: 'Bea: hi', unsent: null}, {...room('Cellar', 1), preview: 'Bea: hi', unsent: null}, {...room('Den', 0), preview: 'You: bye', unsent: 'failed'}]
  const chat = {
    subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => rooms, outbox: {failed: (id: string) => (id === '!Books:x' ? [{body: 'hike.mp4'}, {body: 'and more'}] : [])},
    drafts: createDevice().reopen(),
  } as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><RoomList selected={null} /></AppProvider>))
  const previews = () => [...page.querySelectorAll('.preview')].map(({textContent}) => textContent)
  expect(previews()).toEqual(['You: see you', 'Not sent: hike.mp4', 'Bea: hi', 'You: bye'])
  await act(async () => void vi.advanceTimersByTime(6000))
  expect(previews()).toEqual(['Not sent yet: You: see you', 'Not sent: hike.mp4', 'Bea: hi', 'Not sent: You: bye'])
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

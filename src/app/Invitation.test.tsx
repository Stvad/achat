import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Invitation} from './Invitation'
import {roomHref, roomListHref} from './route'

const LAKE = {id: '!lake', name: 'Lake house', topic: 'Who brings the boat?', invited: true, picture: null, personId: null} as unknown as RoomSummary
const [join, leave] = [vi.fn(async () => LAKE.id), vi.fn(async () => {})]
let page: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  join.mockReset().mockResolvedValue(LAKE.id)
  leave.mockReset().mockResolvedValue()
  location.hash = roomHref(LAKE.id)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  const from = {id: '@bea:x', name: 'Bea', me: false, picture: null}
  const chat = standIn({joining: {invitation: async () => ({from, known: false, reason: 'as you asked'}), join, leave}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Invitation room={LAKE} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const press = (words: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === words)!.click())

it('says who invites, to what and why, and that they’re a stranger', () => {
  for (const words of ['Lake house', 'Who brings the boat?', 'Bea invited you.', '@bea:x', 'as you asked', 'You have no other conversation with them']) expect(page.textContent).toContain(words)
})

it('joins with “Accept”, and only that', async () => {
  await press('Accept')
  expect(join).toHaveBeenCalledExactlyOnceWith({address: LAKE.id, via: []})
  expect(leave).not.toHaveBeenCalled()
  expect(location.hash).toBe(roomHref(LAKE.id))
})

it('declines with “Decline”, and only that, then goes back to the list', async () => {
  await press('Decline')
  expect(leave).toHaveBeenCalledExactlyOnceWith(LAKE.id)
  expect(join).not.toHaveBeenCalled()
  expect(location.hash).toBe(roomListHref)
})

it('stays, and says why, when that didn’t work', async () => {
  leave.mockRejectedValue(new Error('No connection.'))
  await press('Decline')
  expect(page.querySelector('[role=alert]')!.textContent).toBe('No connection.')
  expect(location.hash).toBe(roomHref(LAKE.id))
  leave.mockResolvedValue()
  await press('Decline')
  expect(leave).toHaveBeenCalledTimes(2)
})

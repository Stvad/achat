import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {MessageList} from './MessageList'

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => void vi.unstubAllGlobals())

const from = (who: string, i: number) => ({id: `${i}`, eventId: `$${i}`, roomId: '!a:x', senderId: `@${who}:x`, senderName: who, mine: who === 'me', sentAt: i, body: `from ${who}`, status: 'sent'}) as Message

const show = async (room: Partial<RoomSummary>, ...senders: string[]) => showFrom(0, room, ...senders)
/** Without drawing those before `first`. */
const showFrom = async (first: number, room: Partial<RoomSummary>, ...senders: string[]) => {
  const all = senders.map(from)
  const chat = {subscribe: () => () => {}, version: () => 0, room: () => room, happenings: () => [], drafts: createDevice().reopen()} as unknown as ChatApi
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><MessageList roomId="!a:x" messages={all.slice(first)} rest={all.slice(0, first)} /></AppProvider>))
  const names = [...page.querySelectorAll('.sender')].map(name => `${name.textContent}${name.classList.contains('unseen') ? ', only to a screen reader' : ''}`)
  await act(async () => root.unmount())
  return names
}

it('says in a group who wrote', async () => {
  expect(await show({personId: null}, 'mika', 'mika', 'me', 'jonas')).toEqual(['mika', 'jonas'])
})

it('says it only to a screen reader in a chat with one person', async () => {
  expect(await show({personId: '@mika:x'}, 'mika', 'me', 'mika')).toEqual(['mika, only to a screen reader', 'mika, only to a screen reader'])
})

it('says who everyone is once a third person wrote there', async () => {
  expect(await show({personId: '@mika:x'}, 'mika', 'me', 'theo', 'mika')).toEqual(['mika', 'theo', 'mika'])
})

it('also if that person’s messages are too far back to be drawn', async () => {
  expect(await showFrom(2, {personId: '@mika:x'}, 'theo', 'me', 'mika')).toEqual(['mika'])
})

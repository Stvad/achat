import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, change, panelsFacet, type MessageAction, type RoomAction} from '@/app/extensionPoints'
import {MessageList} from '@/app/MessageList'
import {RoomList} from '@/app/RoomList'
import {roomHref} from '@/app/route'
import {Shortcuts} from '@/app/shortcuts'
import {focusRow} from '@/app/shortcuts/focus'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {peopleFeature} from './people'

// Whoever changes an action changes it wherever it's reached. So nothing may hold on to the one from before.

const ROOM = '!a:x'
const message = {id: '1', eventId: '$1', roomId: ROOM, senderId: '@b:x', senderName: 'B', sentAt: 1, body: 'hello', status: 'sent'} as Message
const room = {id: ROOM, name: 'Lake', lastActivity: 1, unread: 0, mentions: 0, preview: '', topic: ''} as unknown as RoomSummary
const done = vi.fn<(what: string) => void>()
const nobody = () => false
const chat = {
  subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => [room], room: () => room, messages: () => [message], outbox: {failed: () => []},
  drafts: createDevice().reopen(), joining: {leave: async () => done('left')},
  people: {inRoom: async () => [], banned: async () => [], watch: () => () => {}}, roomSettings: {allowed: async () => ({unban: nobody}), powers: async () => () => []},
} as unknown as ChatApi
const runtime = resolveFacetRuntimeSync([
  peopleFeature,
  actionsFacet.of({about: 'message', id: 'thank', label: 'Thank', keys: 't', swipeIcon: '♥', run: () => done('thanked')}),
  change(actionsFacet, 'thank', (thank: MessageAction) => ({...thank, label: 'Thank them', run: at => { done('before'); return thank.run(at) }})),
  change(actionsFacet, 'leave', (leave: RoomAction) => ({...leave, label: 'Go', run: at => { done('before'); return leave.run(at) }})),
])
const About = runtime.read(panelsFacet).find(({id}) => id === 'about')!.Component

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('confirm', () => true)
  done.mockClear()
  location.hash = roomHref(ROOM)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})
const show = (what: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{what}</AppProvider>))
const press = (name: string) => act(async () => [...document.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent).startsWith(name))!.click())
const showMessages = () => show(<><section className="conversation"><div className="timeline"><ol><MessageList roomId={ROOM} messages={[message]} /></ol></div></section><Shortcuts /></>)
const row = () => document.querySelector<HTMLElement>('.message')!

it('from the menu of a message', async () => {
  await showMessages()
  await press('Message options')
  await press('Thank them')
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('with a swipe', async () => {
  await showMessages()
  const touch = (type: string, clientX: number) => act(async () => void row().dispatchEvent(new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX, clientY: 100})))
  await touch('pointerdown', 100)
  await touch('pointermove', 130)
  await touch('pointermove', 260)
  await touch('pointerup', 260)
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('with keys', async () => {
  await showMessages()
  focusRow(row())
  const event = new KeyboardEvent('keydown', {key: 't', code: 'KeyT', bubbles: true, cancelable: true})
  Object.defineProperty(event, 'isTrusted', {value: true})
  await act(async () => void row().dispatchEvent(event))
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('from the menu of a conversation', async () => {
  await show(<RoomList selected={null} />)
  await press('Options for Lake')
  await press('Go')
  expect(done.mock.calls.flat()).toEqual(['before', 'left'])
})

it('with a button of its own', async () => {
  await show(<About roomId={ROOM} argument={null} onClose={() => {}} />)
  await press('Leave this room')
  expect(done.mock.calls.flat()).toEqual(['before', 'left'])
})

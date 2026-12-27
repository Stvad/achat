import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {Timeline} from './Timeline'

const line = (i: number) => ({
  id: `${i}`, eventId: `$${i}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: i, mine: false, kind: 'm.text', body: `line ${i}`,
  caption: null, content: {}, status: 'sent', reactions: [], seenBy: [],
}) as unknown as Message
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(from + i))
let messages: Message[]
let version = 0
let missed: PromiseWithResolvers<boolean> | null
const listeners = new Set<() => void>()
const load = (now: Message[]) => act(async () => {
  messages = now
  version++
  listeners.forEach(listener => listener())
})
const chat = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  messages: () => messages,
  room: () => null,
  history: {hasOlder: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false},
  reading: {firstUnread: async () => '$200', missed: () => missed && missed.promise, markRead: async () => {}},
  threads: {here: null},
  drafts: createDevice().reopen(),
} as unknown as ChatApi

const open = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Timeline roomId="!r" covered={false} /></AppProvider>))
const firstUnread = () => page.querySelector('.unread-line')?.nextElementSibling?.getAttribute('data-event')

const runtime = resolveFacetRuntimeSync([])
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  messages = lines(0, 500)
  missed = null
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

it('opens at the first unread message, also when that’s further back than it would draw', async () => {
  await open()
  expect(firstUnread()).toBe('$200')
  expect(page.querySelector('[data-opening]')).toBeNull()
  expect(page.querySelectorAll('.message').length).toBeLessThan(400)
})

it('goes there again when what was missed makes the list start over', async () => {
  missed = Promise.withResolvers()
  await open()
  await load(lines(900, 920))
  await load(lines(0, 920))
  expect(firstUnread()).toBeUndefined()
  await act(async () => missed!.resolve(true))
  expect(firstUnread()).toBe('$200')
})

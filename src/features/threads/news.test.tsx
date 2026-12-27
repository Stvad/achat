import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, roomActionsFacet} from '@/app/extensionPoints'
import {panelHref, roomHref, threadHref} from '@/app/route'
import type {ChatApi, Message, ThreadSummary} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {threadsFeature} from '.'

const ROOM = '!r:x'
const runtime = resolveFacetRuntimeSync(threadsFeature)
const {Component: News} = runtime.read(roomActionsFacet).find(({id}) => id === 'thread-news')!

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['the only thread with something new', {news: ['$a']}, 'Thread, 1 new', threadHref(ROOM, '$a')],
  ['all of them if there are more', {news: ['$a', '$b']}, 'Threads, 2 new', panelHref(ROOM, 'threads')],
  ['all of them if that one is open already', {news: ['$a'], at: threadHref(ROOM, '$a')}, 'Threads, 1 new', panelHref(ROOM, 'threads')],
  ['it without a number if some may be steps', {news: ['$a'], mayBeFewer: true}, 'Thread, new', threadHref(ROOM, '$a')],
  ['all of them if something wasn’t sent, which can be in another', {news: ['$a'], failed: true}, 'Threads, something wasn’t sent', panelHref(ROOM, 'threads')],
])('the header leads to %s', async (_, {news, failed = false, mayBeFewer = false, at = roomHref(ROOM)}: {news: string[]; failed?: boolean; mayBeFewer?: boolean; at?: string}, label, href) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = at
  const threads = {unread: () => news.length, mayBeFewer: () => mayBeFewer, failed: () => failed, news: () => news.map(threadId => ({threadId}))}
  const chat = {subscribe: () => () => {}, version: () => 0, threads, drafts: createDevice().reopen()} as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><News roomId={ROOM} /></AppProvider>))
  const link = page.querySelector('a')!
  expect([link.getAttribute('aria-label'), link.getAttribute('href')]).toEqual([label, href])
  await act(async () => root.unmount())
})

it.each([
  ['how many are new', {unread: 3}, '3 new'],
  ['no number if some may be steps', {unread: 3, mayBeFewer: true}, 'New'],
  ['nothing if nothing is', {unread: 0}, undefined],
])('the message that a thread is about says %s', async (_, news, badge) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const {Component: Replies} = runtime.read(messageExtrasFacet).find(({id}) => id === 'thread-replies')!
  const thread: ThreadSummary = {replies: 4, lastAt: 1, mayBeFewer: false, failed: false, people: [], last: null, ...news}
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}, drafts: createDevice().reopen()} as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Replies message={{roomId: ROOM, eventId: '$a', thread} as Message} /></AppProvider>))
  expect(page.querySelector('.badge')?.textContent).toBe(badge)
  await act(async () => root.unmount())
})

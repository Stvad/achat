import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, roomActionsFacet} from '@/app/extensionPoints'
import {panelHref, roomHref, threadHref} from '@/app/route'
import type {Message, ThreadSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {threadsFeature} from '.'

const ROOM = '!r:x'
const runtime = resolveFacetRuntimeSync(threadsFeature)
const {Component: Threads} = runtime.read(roomActionsFacet).find(({id}) => id === 'thread-news')!

afterEach(() => vi.unstubAllGlobals())

interface State {unread?: number; news?: string[]; failed?: boolean; mayBeFewer?: boolean; draft?: boolean; invited?: boolean; at?: string}

const inHeader = async ({news = [], unread = news.length, failed = false, mayBeFewer = false, draft = false, invited = false, at = roomHref(ROOM)}: State) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = at
  const threads = {unread: () => unread, mayBeFewer: () => mayBeFewer, failed: () => failed, news: () => news.map(threadId => ({threadId}))}
  const drafts = createDevice().reopen()
  if (draft) drafts.save('text', `${ROOM} $a`, {text: 'half'})
  const chat = standIn({threads, drafts, room: () => ({invited})})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Threads roomId={ROOM} /></AppProvider>))
  const link = page.querySelector('a')
  const seen = link && {label: link.getAttribute('aria-label'), href: link.getAttribute('href'), sign: link.querySelector('.badge')}
  await act(async () => root.unmount())
  return seen
}

it.each([
  ['all threads if nothing is new', {}, 'Threads', panelHref(ROOM, 'threads')],
  ['the only thread with something new', {news: ['$a']}, 'Thread, 1 new', threadHref(ROOM, '$a')],
  ['all of them if there are more', {news: ['$a', '$b']}, 'Threads, 2 new', panelHref(ROOM, 'threads')],
  ['all of them if that one is open already', {news: ['$a'], at: threadHref(ROOM, '$a')}, 'Threads, 1 new', panelHref(ROOM, 'threads')],
  ['it without a number if some may be steps', {news: ['$a'], mayBeFewer: true}, 'Thread, new', threadHref(ROOM, '$a')],
  ['all of them if something wasn’t sent, which can be in another', {news: ['$a'], failed: true}, 'Threads, something wasn’t sent', panelHref(ROOM, 'threads')],
  ['all of them if one has a draft', {draft: true}, 'Threads, with a draft', panelHref(ROOM, 'threads')],
])('the header leads to %s', async (_, state: State, label, href) => {
  expect(await inHeader(state)).toMatchObject({label, href})
})

it.each([
  ['no sign if nothing is new', {}, undefined],
  ['how many are new', {news: ['$a'], unread: 3}, '3'],
  ['many in a short form', {news: ['$a'], unread: 100}, '99+'],
  ['no number if some may be steps', {news: ['$a'], unread: 3, mayBeFewer: true}, ''],
  ['how many are new, before a draft', {news: ['$a'], draft: true}, '1'],
  ['that something wasn’t sent, before what’s new', {news: ['$a'], failed: true}, '!'],
])('the icon in the header has %s', async (_, state: State, sign) => {
  expect((await inHeader(state))?.sign?.textContent).toBe(sign)
})

it('isn’t there for an invitation', async () => {
  expect(await inHeader({invited: true})).toBeNull()
})

it.each([
  ['how many are new', {unread: 3}, '3 new'],
  ['no number if some may be steps', {unread: 3, mayBeFewer: true}, 'New'],
  ['nothing if nothing is', {unread: 0}, undefined],
])('the message that a thread is about says %s', async (_, news, badge) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const {Component: Replies} = runtime.read(messageExtrasFacet).find(({id}) => id === 'thread-replies')!
  const thread: ThreadSummary = {replies: 4, lastAt: 1, mayBeFewer: false, failed: false, people: [], last: null, ...news}
  const chat = standIn()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Replies message={{roomId: ROOM, eventId: '$a', thread} as Message} /></AppProvider>))
  expect(page.querySelector('.badge')?.textContent).toBe(badge)
  await act(async () => root.unmount())
})

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, roomActionsFacet, threadActionsFacet} from '@/app/extensionPoints'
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

interface State {unread?: number; news?: string[]; failed?: boolean; mayBeFewer?: boolean; draft?: boolean; file?: boolean; invited?: boolean; at?: string}

const inHeader = async ({news = [], unread = news.length, failed = false, mayBeFewer = false, draft = false, file = false, invited = false, at = roomHref(ROOM)}: State, then?: (icon: HTMLButtonElement) => Promise<void>, Control = Threads) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  history.replaceState({}, '', at)
  dispatchEvent(new HashChangeEvent('hashchange'))
  const threads = {unread: () => unread, mayBeFewer: () => mayBeFewer, failed: () => failed, news: () => news.map(threadId => ({threadId}))}
  const drafts = createDevice().reopen()
  if (draft) drafts.save('text', `${ROOM} $a`, {text: 'half'})
  if (file) await drafts.files.keep('staging', `${ROOM} $a`, drafts.files.newId(), new File(['x'], 'x'))
  const chat = standIn({threads, drafts, room: () => ({invited})})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Control roomId={ROOM} /></AppProvider>))
  const icon = page.querySelector('button')
  const badge = icon?.querySelector('.badge')
  const seen = icon && {label: icon.getAttribute('aria-label'), sign: badge ? [badge.className.replace('badge', '').trim(), badge.textContent] : null}
  if (then) await then(icon!)
  await act(async () => root.unmount())
  page.remove()
  return seen
}

const press = (icon: HTMLElement, timeStamp: number) => act(async () => {
  icon.dispatchEvent(Object.defineProperty(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: 370, clientY: 30}), 'timeStamp', {value: timeStamp}))
})

it.each([
  ['only the icon if nothing is new', {}, 'Threads', null],
  ['how many are new', {news: ['$a'], unread: 3}, 'Threads, 3 new', ['', '3']],
  ['99 as the highest number', {unread: 99}, 'Threads, 99 new', ['', '99']],
  ['a sign for more than that', {unread: 100}, 'Threads, 100 new', ['', '99+']],
  ['a dot if some may be steps', {unread: 1, mayBeFewer: true}, 'Threads, new', ['dot', '']],
  ['a pencil for a draft', {draft: true}, 'Threads, with a draft', ['draft-badge', '']],
  ['a pencil for a file that waits', {file: true}, 'Threads, with a draft', ['draft-badge', '']],
  ['what’s new before a draft', {unread: 1, draft: true}, 'Threads, 1 new', ['', '1']],
  ['that something wasn’t sent before all else', {unread: 1, failed: true, draft: true}, 'Threads, something wasn’t sent', ['not-sent-badge', '!']],
  ['that it closes the list', {at: panelHref(ROOM, 'threads')}, 'Close threads', null],
  ['that it leads from a thread to all of them', {unread: 1, at: threadHref(ROOM, '$a')}, 'All threads, 1 new', ['', '1']],
  ['that it opens them where another page is over a thread', {at: panelHref(ROOM, 'about', undefined, '$a')}, 'Threads', null],
])('the header has %s', async (_, state: State, label, sign) => {
  expect(await inHeader(state)).toEqual({label, sign})
})

it.each([
  ['opens all threads if nothing is new', {}, panelHref(ROOM, 'threads')],
  ['opens the only thread with something new', {news: ['$a']}, threadHref(ROOM, '$a')],
  ['opens all of them if there are more', {news: ['$a', '$b']}, panelHref(ROOM, 'threads')],
  ['opens all of them if something wasn’t sent, which can be in another', {news: ['$a'], failed: true}, panelHref(ROOM, 'threads')],
  ['opens that thread from under another page', {news: ['$a'], at: panelHref(ROOM, 'about', undefined, '$a')}, threadHref(ROOM, '$a')],
  ['closes the list', {news: ['$a'], at: panelHref(ROOM, 'threads')}, roomHref(ROOM)],
  ['leads from a thread to all of them, also with something new in only one', {news: ['$b'], at: threadHref(ROOM, '$a')}, panelHref(ROOM, 'threads')],
])('the icon %s', async (_, state: State, href) => {
  await inHeader(state, async icon => {
    await press(icon, 1000)
    await press(icon, 1150) // the second half of a double tap
  })
  expect(location.hash).toBe(href)
})

it('a thread’s own header leads to all of them, too', async () => {
  const {Component: ToList} = runtime.read(threadActionsFacet).find(({id}) => id === 'all-threads')!
  await inHeader({at: threadHref(ROOM, '$a')}, icon => press(icon, 1000), ToList)
  expect(location.hash).toBe(panelHref(ROOM, 'threads'))
})

it('closes nothing in another conversation', async () => {
  const there = threadHref('!other:x', '$a')
  await inHeader({at: there}, icon => press(icon, 1000))
  expect(location.hash).not.toBe(roomHref('!other:x'))
})

it('closes again what it opened', async () => {
  await inHeader({}, async icon => {
    await press(icon, 1000)
    await vi.waitFor(() => act(async () => expect(icon.getAttribute('aria-label')).toBe('Close threads')))
    await press(icon, 2000)
  })
  expect(location.hash).toBe(roomHref(ROOM))
})

it('isn’t there for an invitation', async () => {
  expect(await inHeader({invited: true})).toBeNull()
})

it.each([
  ['how many are new', {unread: 3}, '3 new'],
  ['no number if some may be steps', {unread: 3, mayBeFewer: true}, 'New'],
  ['nothing if nothing is', {unread: 0}, undefined],
  ['that something in it wasn’t sent', {unread: 0, failed: true}, 'Not sent'],
])('the message that a thread is about says %s', async (_, news, badge) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const {Component: Replies} = runtime.read(messageExtrasFacet).find(({id}) => id === 'thread-replies')!
  const thread: ThreadSummary = {replies: 4, lastAt: 1, mayBeFewer: false, failed: false, people: [], last: null, ...news}
  const chat = standIn()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Replies message={{roomId: ROOM, eventId: '$a', thread} as Message} /></AppProvider>))
  expect(page.querySelector('.badge, .unsent-sign')?.textContent).toBe(badge)
  await act(async () => root.unmount())
})

it('the message that a thread is about shows who wrote there, and what came last', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const {Component: Replies} = runtime.read(messageExtrasFacet).find(({id}) => id === 'thread-replies')!
  const thread: ThreadSummary = {
    replies: 4, lastAt: 1, unread: 0, mayBeFewer: false, failed: false, people: [{id: '@bea:x', name: 'Bea', picture: null}, {id: '@cem:x', name: 'Cem', picture: null}],
    last: {senderName: 'Bea', mine: false, trustIssue: null, words: 'or dumplings'},
  }
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={standIn()} runtime={runtime}><Replies message={{roomId: ROOM, eventId: '$a', thread} as Message} /></AppProvider>))
  expect([page.querySelector<HTMLElement>('.thread-people')?.title, page.querySelector('.thread-last')?.textContent]).toEqual(['Bea, Cem', 'Bea or dumplings'])
  await act(async () => root.unmount())
})

it('the message that a thread is about says that something waits there, also before its first reply', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const drafts = createDevice().reopen()
  const {Component} = runtime.read(messageExtrasFacet).find(({id}) => id === 'thread-replies')!
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={standIn({threads: {here: null}, drafts})} runtime={runtime}><Component message={{roomId: ROOM, eventId: '$a', thread: null} as Message} /></AppProvider>))
  expect(page.textContent).toBe('')
  await act(async () => void await drafts.files.keep('staging', `${ROOM} $a`, drafts.files.newId(), new File(['x'], 'x')))
  const link = page.querySelector('a')!
  expect([link.textContent, link.getAttribute('href')]).toEqual(['Draft', threadHref(ROOM, '$a')])
  await act(async () => root.unmount())
})

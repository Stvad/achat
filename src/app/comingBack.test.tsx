import {flushSync} from 'react-dom'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {createAddresses} from './addresses.testing'
import {Composer} from './Composer'
import {AppProvider, composersOf} from './context'
import {panelsFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'
import type {Extensions} from './extensions/running'
import {keepBeside} from './leftBeside'
import {RoomView} from './RoomView'
import {panelHref, readRoute, roomHref, roomListHref, threadHref, THREADS, useRoute, writeHref} from './route'
import {conversationAt, focusAt, takeFocus} from './shortcuts/focus'

// Where the cursor is, and what's drawn, when a conversation opens with what was beside it. What comes back and when is in leftBeside.test.ts.

vi.mock('./beside', () => ({hasRoomBeside: () => true, useRoomBeside: () => true, watchRoomBeside: () => () => {}, hasListBeside: () => true}))
vi.mock('./Conversation', () => ({Conversation: ({roomId, covered, textBox = true}: {roomId: string; covered: boolean; textBox?: boolean}) => textBox && mayWrite && <Composer roomId={roomId} covered={covered} />}))

const [LAKE, WORK] = ['!lake:x', '!work:x']
const [lake, work, thread] = [roomHref(LAKE), roomHref(WORK), threadHref(LAKE, '$t')]
const addresses = createAddresses()

const chatOf = (here: string | null): ChatApi => standIn({
  room: id => ({id, name: id, topic: '', picture: null, personId: null, invited: false, encrypted: true}), messages: () => [],
  identities: {watch: () => () => {}, isAloneWith: () => false}, roomExtensions: {open: () => () => {}, list: () => []},
  threads: {here, in: () => inThread, of: async () => null},
})
const inThread: ChatApi = chatOf('$t')
const extensions = {subscribe: () => () => {}, version: () => 0, follow: () => () => {}} as unknown as Extensions
const PAGES = [{id: 'search', title: 'Search', beside: true, Component: () => <input autoFocus />}, {id: THREADS, title: 'Threads', beside: true, Component: () => <button>A thread</button>}]
const runtime = resolveFacetRuntimeSync(PAGES.map(page => panelsFacet.of(page)))
const layers = {read: () => PAGES} as unknown as Layers

/** What was drawn, each time: the conversation, and what's beside it. */
let drawn: string[]
const App = ({chat}: {chat: ChatApi}) => {
  const {roomId, around, threadId, panel, argument} = useRoute()
  if (roomId !== null) drawn.push([roomId, threadId ?? panel ?? 'nothing'].join(' '))
  return <AppProvider chat={chat} runtime={runtime} extensions={extensions}>
    <nav><a href={lake}>Lake house</a></nav>
    {roomId !== null && <RoomView key={roomId} roomId={roomId} around={around} threadId={threadId} panel={panel} argument={argument} />}
  </AppProvider>
}

let mayWrite: boolean
let page: HTMLElement
let root: Root
let end: () => void
let chat: ChatApi
beforeEach(() => {
  localStorage.clear()
  drawn = []
  mayWrite = true
  addresses.start(roomListHref)
  chat = chatOf(null)
  end = keepBeside({chat, layers, userId: '@me:x'})
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
  flushSync(() => root.render(<App chat={chat} />))
})
afterEach(() => {
  takeFocus()
  root.unmount()
  page.remove()
  end()
})

const open = (href: string) => flushSync(() => addresses.open(href))
/** As the keys for the next conversation do it, or ⌘K. */
const openByKeys = (href: string) => {
  const from = readRoute(location.hash)
  flushSync(() => {
    addresses.open(href)
    focusAt(readRoute(href), from)
  })
}
const link = () => page.querySelector<HTMLElement>('nav a')!
/** Where what's typed goes, and where the focus is. */
const placeOf = (element: Element | null) => (element?.closest('.thread') ? 'thread' : element?.closest('.panel') ? 'page' : element?.closest('.conversation') ? 'conversation' : element === link() ? 'link' : null)
const settled = async () => { await vi.waitFor(() => expect(page.querySelector(`[data-room="${LAKE}"]`)).not.toBeNull()) }
const leaveWith = (href: string) => {
  open(href)
  open(work)
  ;(document.activeElement as HTMLElement).blur()
  drawn = []
}

it.each([['a thread', thread, '$t'], ['a search, which takes the focus as it opens', panelHref(LAKE, 'search'), 'search'], ['the list of threads', panelHref(LAKE, THREADS), THREADS]])('with %s it’s drawn at once, and the focus stays on what was clicked, or goes to the conversation if keys led there', async (_, href, what) => {
  leaveWith(href)
  link().focus()
  open(lake)
  await settled()
  expect(new Set(drawn)).toEqual(new Set([`${LAKE} ${what}`]))
  expect(placeOf(document.activeElement)).toBe('link')
  expect(placeOf(conversationAt(document.activeElement)), 'and letters go to the conversation').toBe('conversation')
  open(work)
  openByKeys(lake)
  await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe('conversation'))
  expect(document.activeElement!.matches('textarea')).toBe(true)
})

it('“Reply” in a notification has the cursor in the conversation, with the thread beside it', async () => {
  leaveWith(thread)
  open(writeHref(LAKE, null, '$m'))
  await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe('conversation'))
  expect([location.hash, document.activeElement!.matches('textarea')]).toEqual([thread, true])
  const waitsFor = () => composersOf(chat).read(LAKE).answers
  expect(waitsFor(), 'for the message, so that what’s written is an answer to it').toBe('$m')
  open(threadHref(LAKE, '$u'))
  expect(waitsFor(), 'the conversation is still there').toBe('$m')
  open(work)
  expect(waitsFor()).toBeNull()
})

it('the page beside a conversation where nobody can write doesn’t get the focus instead', () => {
  leaveWith(panelHref(LAKE, THREADS))
  mayWrite = false
  link().focus()
  openByKeys(lake)
  expect([page.querySelector('.panel')?.getAttribute('aria-label'), placeOf(document.activeElement)]).toEqual(['Threads', 'link'])
})

it('whoever opens a thread or a search has the cursor there, as before', async () => {
  leaveWith(thread)
  open(lake)
  open(panelHref(LAKE, 'search'))
  expect(placeOf(document.activeElement)).toBe('page')
  open(threadHref(LAKE, '$u'))
  await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe('thread'))
  ;(document.activeElement as HTMLElement).blur()
  expect(placeOf(conversationAt(null))).toBe('thread')
})

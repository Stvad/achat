import {useLayoutEffect} from 'react'
import {flushSync} from 'react-dom'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {createAddresses} from './addresses.testing'
import {ask, callOffQuestions, useAsk} from './ask'
import {asked} from './ask.testing'
import {Composer} from './Composer'
import {AppProvider, composersOf, useChat} from './context'
import {actionsFacet, panelsFacet, type AppAction, type Place} from './extensionPoints'
import type {Layers} from './extensions/layers'
import type {Extensions} from './extensions/running'
import {leaveScreen, wayBack} from './leave'
import {keepBeside} from './leftBeside'
import {RoomView} from './RoomView'
import {changedHref, hasComeBack, panelHref, readRoute, roomHref, roomListHref, screenHref, threadHref, THREADS, useRoute, writeHref} from './route'
import {conversationAt, focusAt, goTo, noteUse, takeFocus} from './shortcuts/focus'
import {shellShortcuts} from './shortcuts/shell'

// Where the cursor is, and what's drawn, when a conversation opens with what was beside it. What comes back and when is in leftBeside.test.ts.

const window_ = vi.hoisted(() => ({isWide: true, listeners: new Set<() => void>()}))
vi.mock('./beside', async () => {
  const {useSyncExternalStore} = await import('react')
  const [watchRoomBeside, hasRoomBeside] = [(listener: () => void) => (window_.listeners.add(listener), () => void window_.listeners.delete(listener)), () => window_.isWide]
  return {hasRoomBeside, useRoomBeside: () => useSyncExternalStore(watchRoomBeside, hasRoomBeside), watchRoomBeside, hasListBeside: () => true}
})
const resize = (isWide: boolean) => {
  window_.isWide = isWide
  // The page can be drawn between two of them.
  window_.listeners.forEach(listener => flushSync(listener))
}
const device = vi.hoisted(() => ({isOnlyTouched: false}))
vi.mock('./shortcuts/keyboards', async original => ({...await original<typeof import('./shortcuts/keyboards')>(), isOnlyTouched: () => device.isOnlyTouched}))
vi.mock('./Conversation', () => ({Conversation: ({roomId, covered, textBox = true}: {roomId: string; covered: boolean; textBox?: boolean}) => <>{textBox && mayWrite && <Composer roomId={roomId} covered={covered} />}<Asks roomId={roomId} /></>}))
let askHere: ReturnType<typeof useAsk>
/** As what's in a conversation does it. */
const Asks = ({roomId}: {roomId: string}) => {
  const [own, {here}] = [useAsk(), useChat().threads]
  useLayoutEffect(() => { if (roomId === LAKE && here === null) askHere = own })
  return null
}

const [LAKE, WORK] = ['!lake:x', '!work:x']
const [lake, work, thread] = [roomHref(LAKE), roomHref(WORK), threadHref(LAKE, '$t')]
const addresses = createAddresses()

const changes = new Set<() => void>()
let inTheThread: Message[]
const chatOf = (here: string | null): ChatApi => standIn({
  subscribe: listener => (changes.add(listener), () => changes.delete(listener)),
  room: id => ({id, name: id, topic: '', picture: null, personId: null, invited: false, encrypted: true}), messages: () => (here === null ? [] : inTheThread),
  identities: {watch: () => () => {}, isAloneWith: () => false}, roomExtensions: {open: () => () => {}, list: () => []},
  threads: {here, in: (_: string, threadId: string) => (threadId === '$u' ? inOther : inThread), of: async () => null},
})
const inThread: ChatApi = chatOf('$t')
const inOther: ChatApi = chatOf('$u')
const extensions = {subscribe: () => () => {}, version: () => 0, follow: () => () => {}} as unknown as Extensions
const PAGES = [{id: 'search', title: 'Search', beside: true, Component: () => <input autoFocus />}, {id: THREADS, title: 'Threads', beside: true, Component: () => <button>A thread</button>}, {id: 'about', title: 'About', beside: true, Component: () => <button>Leave</button>},
  {id: 'photo', title: 'Photo', Component: () => <button>Next</button>}, {id: 'sharedPhoto', title: 'Photo', under: 'about', Component: () => <button>Next</button>}]
const runtime = resolveFacetRuntimeSync(PAGES.map(page => panelsFacet.of(page)))
const layers = {read: () => PAGES} as unknown as Layers

/** What was drawn, each time: the conversation, and what's beside it. */
let drawn: string[]
const App = ({chat}: {chat: ChatApi}) => {
  const {roomId, ...place} = useRoute()
  if (roomId !== null) drawn.push([roomId, place.threadId ?? place.panel ?? 'nothing'].join(' '))
  return <AppProvider chat={chat} runtime={runtime} extensions={extensions}>
    <nav><a href={lake}>Lake house</a></nav>
    {roomId !== null && <RoomView key={roomId} roomId={roomId} {...place} />}
  </AppProvider>
}

let mayWrite: boolean
let page: HTMLElement
let root: Root
let end: () => void
let chat: ChatApi
beforeEach(() => {
  device.isOnlyTouched = false
  localStorage.clear()
  drawn = []
  mayWrite = true
  inTheThread = []
  window_.isWide = true
  addEventListener('focusin', noteUse)
  addEventListener('pointerdown', noteUse, true)
  addresses.start(roomListHref)
  chat = chatOf(null)
  end = keepBeside({chat, layers, userId: '@me:x'})
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
  flushSync(() => root.render(<App chat={chat} />))
})
afterEach(() => {
  takeFocus()
  callOffQuestions()
  removeEventListener('focusin', noteUse)
  removeEventListener('pointerdown', noteUse, true)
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

it('a thread that a result of the search opens doesn’t take the cursor from that', () => {
  const search = panelHref(LAKE, 'search')
  open(lake)
  open(search)
  expect(placeOf(document.activeElement)).toBe('page')
  open(changedHref(search, {threadId: '$t', at: '$m', isThreadInstead: true}))
  expect([page.querySelector('.thread.instead textarea') !== null, placeOf(document.activeElement)]).toEqual([true, 'page'])
})

/** As Escape does. */
const closeByKeys = () => flushSync(() => void (resolveFacetRuntimeSync(shellShortcuts).read(actionsFacet).find(({id}) => id === 'close') as AppAction).run({} as Place<'app'>))
const write = (where: 'conversation' | 'thread') => page.querySelector<HTMLElement>(`.${where} textarea`)!.focus()

describe('once Escape has closed what was open, the cursor is where it was', () => {
  it.each(['search', 'about', 'photo'].flatMap(id => (['conversation', 'thread'] as const).map(where => [id, where] as const)))('%s, opened from the %s', async (id, where) => {
    open(thread)
    write(where)
    open(panelHref(LAKE, id, undefined, where === 'thread' ? '$t' : null))
    ;(document.activeElement as HTMLElement).blur()
    closeByKeys()
    expect(location.hash).toBe(thread)
    await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe(where))
  })

  it('a photo over a page, opened from the conversation or from that page', async () => {
    for (const [id, where] of [['photo', 'conversation'], ['sharedPhoto', 'page']] as const) {
      open(thread)
      write('conversation')
      open(panelHref(LAKE, 'about'))
      open(panelHref(LAKE, id))
      ;(document.activeElement as HTMLElement).blur()
      closeByKeys()
      expect(readRoute(location.hash).panel).toBe('about')
      await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe(where))
    }
  })
})

it('a page that keys open over a thread has the focus, for the next keys', async () => {
  open(thread)
  write('conversation')
  flushSync(() => goTo(panelHref(LAKE, 'about')))
  await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe('page'))
})

it('letters typed without a cursor go to the thread with the result, also once the search beside it is closed', () => {
  open(lake)
  write('conversation')
  open(panelHref(LAKE, 'search'))
  open(changedHref(panelHref(LAKE, 'search'), {threadId: '$t', at: '$m', isThreadInstead: true}))
  ;(document.activeElement as HTMLElement).blur()
  expect(placeOf(conversationAt(null))).toBe('thread')
  flushSync(() => void wayBack(LAKE, '$t', null).fromPanel())
  expect([location.hash, placeOf(conversationAt(null))]).toEqual([thread, 'thread'])
})

it.each([['with a mouse or a keyboard', false], ['on a tablet', true]])('“Reply” in a notification for another thread has the cursor in that, not in the one that was there, %s', async (_, isOnlyTouched) => {
  device.isOnlyTouched = isOnlyTouched
  open(thread)
  write('thread')
  open(writeHref(LAKE, '$u', '$m'))
  await vi.waitFor(() => expect(page.querySelector('.room')!.getAttribute('data-thread')).toBe('$u'))
  expect(placeOf(document.activeElement)).toBe('thread')
})

it.each([['a click', 'thread'], ['nothing', 'conversation']])('after Settings the cursor is where somebody was: with %s in the thread that came back, in the %s', async (used, where) => {
  leaveWith(thread)
  open(lake)
  if (used === 'a click') page.querySelector<HTMLElement>('.thread textarea')!.focus()
  open(screenHref('settings'))
  expect(page.querySelector('.room')).toBeNull()
  flushSync(() => leaveScreen(true))
  await vi.waitFor(() => expect(placeOf(document.activeElement)).toBe(where))
  ;(document.activeElement as HTMLElement).blur()
  expect(placeOf(conversationAt(null)), 'and so for letters typed without it').toBe(where)
})

it('a page that came back counts as used once it’s pressed, not when it takes the focus by itself', () => {
  leaveWith(panelHref(LAKE, 'search'))
  open(lake)
  expect(hasComeBack()).toBe(true)
  page.querySelector('.panel input')!.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
  expect(hasComeBack()).toBe(false)
})

/** What waits for the message that “Reply” in a notification was about, in the conversation and in the thread. */
const waiting = () => [composersOf(chat), composersOf(chat).in('$t')].map(composers => composers.read(LAKE).answers)
it('an answer that was begun goes on when the window gets narrow, and what came back is out of its way', async () => {
  leaveWith(thread)
  open(writeHref(LAKE, null, '$m'))
  await vi.waitFor(() => expect(waiting()).toEqual(['$m', null]))
  resize(false)
  expect([location.hash, waiting()[0], placeOf(document.activeElement)]).toEqual([lake, '$m', 'conversation'])
  open(thread)
  expect(waiting()[0], 'until something covers it').toBeNull()
})

it('an answer in a thread ends with that', async () => {
  open(writeHref(LAKE, '$t', '$m'))
  await vi.waitFor(() => expect(waiting()).toEqual([null, '$m']))
  open(lake)
  expect(waiting()).toEqual([null, null])
})

describe('a question that’s open in the conversation', () => {
  const LEAVE = {title: 'Leave “Lake house”?', yes: 'Leave'}
  const begin = async () => {
    const answered = vi.fn()
    void askHere(LEAVE).then(answered)
    await vi.waitFor(() => expect(asked()).toBe(LEAVE.title))
    return answered
  }
  /** Only what's waiting already. A question that closes tells at once. */
  const isStillOpen = async (answered: ReturnType<typeof vi.fn>, why: string) => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect([asked(), answered.mock.calls], why).toEqual([LEAVE.title, []])
  }

  it('stays when what came back goes and comes by itself, and closes once somebody goes elsewhere', async () => {
    leaveWith(thread)
    open(lake)
    const answered = await begin()
    resize(false)
    expect(location.hash).toBe(lake)
    await isStillOpen(answered, 'the window got narrow')
    resize(true)
    expect(location.hash).toBe(thread)
    await isStillOpen(answered, 'and wide')
    inTheThread = [{kind: 'deleted'} as Message]
    flushSync(() => changes.forEach(tell => tell()))
    expect(location.hash).toBe(lake)
    await isStillOpen(answered, 'nothing is left of the thread')
    open(work)
    await vi.waitFor(() => expect([asked(), answered.mock.calls]).toEqual([null, [[false]]]))
  })

  it('closes when somebody closes what came back, though the address is then the same as when that goes by itself', async () => {
    leaveWith(thread)
    open(lake)
    const answered = await begin()
    page.querySelector<HTMLElement>('.thread .back')!.click()
    expect(location.hash).toBe(lake)
    await vi.waitFor(() => expect([asked(), answered.mock.calls]).toEqual([null, [[false]]]))
  })

  it('stays if it was asked just before the browser told of the address, which then changes', async () => {
    leaveWith(thread)
    addresses.open(lake, true)
    const answered = vi.fn()
    void ask(LEAVE).then(answered)
    await vi.waitFor(() => expect(asked()).toBe(LEAVE.title))
    flushSync(() => dispatchEvent(new HashChangeEvent('hashchange')))
    expect(location.hash).toBe(thread)
    await isStillOpen(answered, 'it was asked there')
  })
})

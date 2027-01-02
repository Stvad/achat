import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, FoundMessage, Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from '@/features/replies'
import {searchMessagesFeature} from '@/features/searchMessages'
import {threadsFeature} from '@/features/threads'
import {timelineButtonsFeature} from '@/features/timelineButtons'
import {createAddresses} from './addresses.testing'
import {AppProvider} from './context'
import {panelsFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'
import type {Extensions} from './extensions/running'
import {keepBeside} from './leftBeside'
import {aroundHref, panelHref, readRoute, roomHref, roomListHref, routeNow, threadHref, useRoute} from './route'
import {RoomView} from './RoomView'
import {passTime, stopClock} from './settled.testing'
import {Shortcuts} from './shortcuts'
import {GO_TO_NEWEST} from './shortcuts/focus'
import {shellShortcuts} from './shortcuts/shell'

// Somebody goes through the results of a search beside the conversation: real parts of the page, with rows that are all of the same height.

const window_ = vi.hoisted(() => ({isWide: true}))
vi.mock('./beside', () => ({hasRoomBeside: () => window_.isWide, useRoomBeside: () => window_.isWide, watchRoomBeside: () => () => {}, hasListBeside: () => true}))

const ROOM = '!r:x'
const [room, search] = [roomHref(ROOM), panelHref(ROOM, 'search')]
const line = (name: string, more: Partial<Message> = {}) => ({
  id: name, eventId: `$${name}`, roomId: ROOM, senderId: '@a:x', senderName: 'Ada', sentAt: 1, mine: false, kind: 'm.text', body: `line ${name}`, caption: null, content: {}, linked: [],
  status: 'sent', reactions: [], seenBy: [], threadId: null, thread: null, trustIssue: null, attachment: null, replyTo: null, ...more,
}) as unknown as Message
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(`${from + i}`))
const QUOTING = line('495', {replyTo: {id: '$480', state: 'known', senderName: 'Ada', text: 'line 480', trustIssue: null, picture: null}})
const QUOTING_OLD = line('494', {replyTo: {id: '$20', state: 'known', senderName: 'Ada', text: 'line 20', trustIssue: null, picture: null}})
const NEWEST = [...lines(400, 494), QUOTING_OLD, QUOTING, ...lines(496, 500)]
/** What the conversation has loaded. */
let newest: readonly Message[]
/** Far back, and what's around it. */
const AROUND_OLD = lines(0, 40)
const IN_THREAD = [line('450'), ...Array.from({length: 30}, (_, i) => line(`reply-${i}`, {threadId: '$450'}))]
const OLD = '$20'

// What's read while drawing has to be the same each time.
const GARDEN = {id: ROOM, name: 'Garden', topic: '', picture: null, personId: null, invited: false, encrypted: true, notify: 'all', unreadInRoom: 0} as unknown as RoomSummary
const [ROOMS, NONE, NOTHING_SAVED, NO_PLACES] = [[GARDEN], [], new Map(), new Set()]
const INDEX = {reach: 'everything', messages: 1, changes: 1}
const views = new Map<string, ChatApi>()
/** Until then, nobody knows where a message is. */
let server = Promise.resolve()
const listWith = (messages: readonly Message[], eventId: string) => messages.find(message => message.eventId === eventId)
const threadOf = async (_: string, eventId: string) => (eventId.startsWith('$reply') ? '$450' : null)
const viewAt = (threadId: string | null, around: string | null): ChatApi => {
  const key = `${threadId} ${around}`
  const messages = threadId !== null ? IN_THREAD : around !== null ? AROUND_OLD : newest
  const view: ChatApi = views.get(key) ?? standIn({
    ready: () => true, subscribe: () => () => {}, version: () => 0, live: () => true, messages: () => messages, happenings: () => NONE, rooms: () => ROOMS,
    room: () => GARDEN,
    history: {hasOlder: () => false, hasNewer: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadBackTo: async (_, eventId) => listWith(messages, eventId)!.id, find: async (_, eventId) => {
      await server
      const here = threadId === null && around === null ? newest : messages
      if (listWith(here, eventId)) return {id: listWith(here, eventId)!.id, around}
      return listWith(newest, eventId) ? {id: listWith(newest, eventId)!.id, around: null} : {id: listWith(AROUND_OLD, eventId)!.id, around: eventId}
    }},
    reading: {position: async () => '$499', firstUnread: async () => null, missed: () => null, markRead: async () => {}, typing: () => [], setTyping: async () => {}},
    identities: {mayWrite: () => false, others: () => null, doubts: () => NONE, watch: () => () => {}, isAloneWith: () => false},
    replies: {canReply: () => false, load: async () => {}}, replaced: {before: () => null, by: () => null, tooLate: () => NONE}, outbox: {failed: () => NONE, isHeldUp: () => false},
    roomExtensions: {open: () => () => {}, list: () => NONE},
    drafts: {saved: () => NOTHING_SAVED, files: {subscribe: () => () => {}, places: () => NO_PLACES}} as never,
    threads: {here: threadId, in: () => viewAt('$450', null), of: threadOf, unread: () => 0, mayBeFewer: () => false, news: () => NONE, failed: () => false},
    around: {here: around, in: (_, eventId) => viewAt(null, eventId)},
    search: {index: () => INDEX, messages: async () => ({more: null, found: RESULTS.map((id): FoundMessage => ({id, roomId: ROOM, roomName: 'Garden', from: 'Ada', body: `found ${id}`, sentAt: 1, matched: []}))})} as never,
  })
  views.set(key, view)
  return view
}
const RESULTS = ['$490', '$440', OLD, '$reply-3', '$reply-20', '$420']

const extensions = {subscribe: () => () => {}, version: () => 0, follow: () => () => {}} as unknown as Extensions
const runtime = resolveFacetRuntimeSync([
  searchMessagesFeature, threadsFeature, repliesFeature, timelineButtonsFeature, shellShortcuts,
  panelsFacet.of({id: 'photo', title: 'Photo', Component: () => <p>a photo</p>}), panelsFacet.of({id: 'about', title: 'About', beside: true, Component: () => <input aria-label="Name" />}),
])
const layers = {read: () => runtime.read(panelsFacet)} as unknown as Layers
const App = () => {
  const {roomId, ...place} = useRoute()
  return roomId === null ? null : <RoomView roomId={roomId} {...place} />
}

const [HEIGHT, VIEW] = [50, 500]
const rowsOf = (timeline: Element) => [...timeline.querySelectorAll('.message')]
const topIn = (row: Element) => {
  const timeline = row.closest('.timeline')!
  return rowsOf(timeline).indexOf(row) * HEIGHT - timeline.scrollTop
}
let page: HTMLElement
let root: Root
let end: () => void
let addresses: ReturnType<typeof createAddresses>
const tellOfScroll = () => act(async () => page.querySelectorAll('.timeline').forEach(timeline => void timeline.dispatchEvent(new Event('scroll', {bubbles: true}))))
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  await tellOfScroll()
}
const open = async (href: string) => {
  await act(async () => addresses.open(href))
  await settle()
}
const back = async () => {
  await act(async () => addresses.back())
  await settle()
}
beforeEach(async () => {
  stopClock()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return rowsOf(this).length * HEIGHT })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('.message') ? new DOMRect(0, topIn(this), 300, HEIGHT) : new DOMRect(0, 0, 300, VIEW)
  })
  Element.prototype.animate = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  views.clear()
  newest = NEWEST
  server = Promise.resolve()
  window_.isWide = true
  addresses = createAddresses() // `restoreAllMocks` ends it
  addresses.start(roomListHref)
  end = keepBeside({chat: viewAt(null, null), layers, userId: '@me:x'})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={viewAt(null, null)} runtime={runtime} extensions={extensions}><App /><Shortcuts /></AppProvider>))
  await open(room)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  end()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const one = <Kind extends HTMLElement = HTMLElement>(selector: string) => page.querySelector<Kind>(selector)
/** Of the conversation or of a thread, whichever isn't behind the other. */
const timeline = () => one('.room > :is(.thread, .conversation):not([inert]) .timeline')!
const conversation = () => one('.conversation .timeline')!
const isInSight = (eventId: string) => {
  const row = timeline().querySelector(`[data-event="${eventId}"]`)
  return !!row && topIn(row) >= 0 && topIn(row) <= VIEW - HEIGHT
}
const first = (within = conversation()) => rowsOf(within).find(row => topIn(row) >= 0)?.getAttribute('data-event')
const scrollTo = async (eventId: string) => {
  conversation().scrollTop += topIn(conversation().querySelector(`[data-event="${eventId}"]`)!)
  await tellOfScroll()
}
const result = (eventId: string) => page.querySelector<HTMLAnchorElement>(`.found a[href$="${encodeURIComponent(eventId)}"]`)!
const press = async (link: HTMLElement) => {
  link.focus()
  await open(link.getAttribute('href')!)
  passTime(1000)
}
const shownResult = () => [...page.querySelectorAll('.found a[aria-current]')].map(link => decodeURIComponent(link.getAttribute('href')!.split('/').at(-1)!))
const openSearch = async () => {
  await open(search)
  const field = one<HTMLInputElement>('input.search')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'line')
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await settle()
  expect(page.querySelectorAll('.found a')).toHaveLength(RESULTS.length)
  return one('[data-panel=search]')!
}
const key = async (name: string) => {
  const event = Object.defineProperty(new KeyboardEvent('keydown', {key: name, code: name, bubbles: true, cancelable: true}), 'isTrusted', {value: true})
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(event))
  await settle()
  passTime(1000)
}
const BACK = 'button[aria-label^="Back to where you were"]'

it('each result shows in the conversation or its thread, marked, with the very same list beside it', async () => {
  const panel = await openSearch()
  for (const eventId of RESULTS) {
    await press(result(eventId))
    expect([isInSight(eventId), shownResult()], eventId).toEqual([true, [eventId]])
    expect(one('[data-panel=search]'), 'not drawn anew, so it’s scrolled as it was').toBe(panel)
    expect(panel.inert).toBe(false)
  }
  expect(one('.thread'), 'the last one is in the conversation itself').toBeNull()
})

it('going back takes one step for each, and at last to where the conversation was', async () => {
  await scrollTo('$470')
  await openSearch()
  for (const eventId of RESULTS) await press(result(eventId))
  expect(addresses.all()).toHaveLength(3 + RESULTS.length)
  for (const eventId of RESULTS.slice(0, -1).toReversed()) {
    await back()
    expect([isInSight(eventId), shownResult()], eventId).toEqual([true, [eventId]])
  }
  await back()
  expect([location.hash, shownResult(), first()]).toEqual([search, [], '$470'])
  await back()
  expect([location.hash, first()]).toEqual([room, '$470'])
})

it.each([['in the usual list', ['$440', '$420']], ['by an old one', ['$440', OLD]]])('after several results %s, one button leads back to where the conversation was', async (_, results) => {
  await scrollTo('$470')
  await openSearch()
  for (const eventId of results) await press(result(eventId))
  await act(async () => one(BACK)!.click())
  await settle()
  expect([first(), one(BACK), routeNow().panel]).toEqual(['$470', null, 'search'])
})

it('whoever goes from an old result to the newest messages is there, not where the conversation was before', async () => {
  await scrollTo('$470')
  await openSearch()
  await press(result(OLD))
  await act(async () => void conversation().dispatchEvent(new Event(GO_TO_NEWEST))) // as Escape does, or what's sent
  await settle()
  expect([location.hash, isInSight('$499')]).toEqual([search, true])
})

it('the same result again goes there again, in no step of its own', async () => {
  await openSearch()
  await press(result('$440'))
  const steps = addresses.all()
  await scrollTo('$470')
  await press(result('$440'))
  expect([isInSight('$440'), addresses.all()]).toEqual([true, steps])
})

it('a thread with a result has the conversation’s place, and closing the search puts it beside that', async () => {
  await openSearch()
  await press(result('$reply-20'))
  const thread = one('.thread')!
  expect([thread.matches('.instead'), thread.inert, one('.conversation')!.inert]).toEqual([true, false, true])
  await act(async () => one('[data-panel=search] .back')!.click())
  await settle()
  expect([location.hash, one('.thread') === thread, thread.matches('.instead'), one('.conversation')!.inert]).toEqual([threadHref(ROOM, '$450'), true, false, false])
  await back()
  expect([location.hash, one('.thread')]).toEqual([search, null])
  await press(result('$reply-20'))
  await act(async () => one('.thread .back')!.click())
  await settle()
  expect([location.hash, one('.thread')]).toEqual([search, null])
})

it('a double click that closes the search leaves the thread that comes into its place', async () => {
  await open(threadHref(ROOM, '$450'))
  await openSearch()
  expect(routeNow()).toMatchObject({threadId: '$450', panel: 'search'})
  const click = (selector: string) => act(async () => void one(selector)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: 900, clientY: 30})))
  await click('[data-panel=search] .back')
  passTime(100)
  await click('.thread .back')
  expect(location.hash).toBe(threadHref(ROOM, '$450'))
  passTime(1000)
  await click('.thread .back')
  await settle()
  expect(location.hash).toBe(room)
})

it('going back to a result that isn’t loaded any more is no step of its own', async () => {
  newest = [line('20'), ...NEWEST]
  views.clear()
  await act(async () => root.render(<AppProvider key="again" chat={viewAt(null, null)} runtime={runtime} extensions={extensions}><App /><Shortcuts /></AppProvider>))
  await openSearch()
  await press(result(OLD))
  expect(routeNow()).toMatchObject({at: OLD, around: null})
  const steps = addresses.all().length
  await press(result('$440'))
  newest = NEWEST // as after a long time without a connection
  await back()
  expect([routeNow().around, routeNow().at, addresses.all().length]).toEqual([OLD, OLD, steps])
})

it('a quote of an old message is a step of its own, and leaves the search there', async () => {
  const panel = await openSearch()
  await act(async () => one('[data-event="$494"] .quote')!.click())
  await settle()
  expect([isInSight(OLD), addresses.all().slice(-2), one('[data-panel=search]') === panel]).toEqual([true, [search, aroundHref(search, OLD)], true])
  await back()
  expect(location.hash).toBe(search)
})

it('a result shows although somebody has opened another page beside it meanwhile, and that page moves nothing', async () => {
  await openSearch()
  const {promise, resolve} = Promise.withResolvers<void>()
  server = promise
  await press(result(OLD))
  await open(panelHref(ROOM, 'about'))
  resolve()
  await settle()
  expect([isInSight(OLD), routeNow().panel]).toEqual([true, 'about'])
  await open(room)
  await openSearch()
  await press(result('$440'))
  await open(panelHref(ROOM, 'about'))
  expect([isInSight('$440'), routeNow().at]).toEqual([true, null])
})

it('going back from a result in a thread leads to where the conversation is now, not to where an earlier search began', async () => {
  await scrollTo('$450')
  await openSearch()
  await press(result('$440'))
  await act(async () => one('[data-panel=search] .back')!.click())
  await settle()
  await scrollTo('$470')
  await openSearch()
  await press(result('$reply-3'))
  await back()
  expect([location.hash, first()]).toEqual([search, '$470'])
})

it('a quote leaves the search there, and a photo over all that does, too', async () => {
  const panel = await openSearch()
  await act(async () => one('[data-event="$495"] .quote')!.click())
  await settle()
  expect([isInSight('$480'), location.hash, one('[data-panel=search]') === panel]).toEqual([true, search, true])
  await open(panelHref(ROOM, 'photo', '$1'))
  expect([one('[data-panel=photo]')!.textContent?.includes('a photo'), one('[data-panel=search]') === panel, panel.inert]).toEqual([true, true, true])
  await key('Escape')
  expect([location.hash, one('[data-panel=photo]'), one('[data-panel=search]') === panel, panel.inert]).toEqual([search, null, true, false])
  expect(isInSight('$480')).toBe(true)
})

it('the arrows go through the results, and Escape closes the search', async () => {
  await openSearch()
  one('input.search')!.focus()
  await key('ArrowUp')
  expect(document.activeElement).toBe(one('input.search'))
  await key('ArrowDown')
  expect(document.activeElement).toBe(result(RESULTS[0]!))
  await key('ArrowDown')
  await press(document.activeElement as HTMLElement)
  expect([isInSight(RESULTS[1]!), document.activeElement === result(RESULTS[1]!)], 'the focus stays, for the next one').toEqual([true, true])
  await key('ArrowDown')
  await key('ArrowDown')
  await press(document.activeElement as HTMLElement)
  expect([isInSight('$reply-3'), document.activeElement === result('$reply-3')], 'also beside a thread').toEqual([true, true])
  for (let i = 0; i < 4; i++) await key('ArrowUp')
  expect(document.activeElement).toBe(one('input.search'))
  await key('Escape')
  expect(one('[data-panel=search]')).toBeNull()
  expect(readRoute(location.hash)).toMatchObject({threadId: '$450', panel: null})
})

it('on a phone two quick taps lead back two steps', async () => {
  window_.isWide = false
  await open(threadHref(ROOM, '$450'))
  await open(panelHref(ROOM, 'about', undefined, '$450'))
  for (const selector of ['[data-panel=about] .back', '.thread .back']) await act(async () => void one(selector)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: 20, clientY: 30})))
  expect(location.hash).toBe(room)
})

it('where there’s no space for it, a result leads away from the search, and going back brings that back', async () => {
  window_.isWide = false
  await openSearch()
  await press(result('$440'))
  expect([location.hash, one('[data-panel=search]'), isInSight('$440')]).toEqual([room, null, true])
  await back()
  expect([location.hash, one('[data-panel=search]')?.matches('.beside')]).toEqual([search, false])
  await press(result('$reply-20'))
  expect([location.hash, one('[data-panel=search]')]).toEqual([threadHref(ROOM, '$450'), null])
})

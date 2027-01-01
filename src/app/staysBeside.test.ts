import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createAddresses} from './addresses.testing'
import type {Layers} from './extensions/layers'
import {leaveOlderPlace, leaveTo, wayBack} from './leave'
import {keepBeside} from './leftBeside'
import {aroundHref, arrivedHref, changedHref, goInstead, goWhereTapped, hrefBehind, messageHref, panelHref, readRoute, roomHref, roomListHref, routeNow, threadHref, THREADS} from './route'

// What's beside a conversation while somebody does other things there. What comes back with a conversation is in leftBeside.test.ts.

const window_ = vi.hoisted(() => ({isWide: true}))
vi.mock('./beside', () => ({hasRoomBeside: () => window_.isWide, watchRoomBeside: () => () => {}}))

const LAKE = '!lake:x'
const [lake, thread, search, about] = [roomHref(LAKE), threadHref(LAKE, '$t'), panelHref(LAKE, 'search'), panelHref(LAKE, 'about')]
const over = (page: string, argument?: string) => panelHref(LAKE, page, argument, '$t')
const CHAT: ChatApi = standIn({ready: () => true, subscribe: () => () => {}, room: () => ({invited: false}) as never, threads: {in: () => standIn({messages: () => []})}})
const PAGES = [{id: THREADS, beside: true}, {id: 'about', beside: true}, {id: 'search', beside: true}, {id: 'shared', beside: true}, {id: 'photo'}, {id: 'forward'}, {id: 'sharedPhoto', under: 'shared'}]
const addresses = createAddresses()
const now = () => location.hash
/** As its button does. */
const close = (under?: string) => {
  const {threadId, around, panel} = routeNow()
  const way = wayBack(LAKE, threadId, around)
  return panel === null ? way.fromThread() : way.fromPanel(under)
}

let clock = 0
let end = () => {}
beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => clock += 1000) // no second taps
  localStorage.clear()
  window_.isWide = true
  addresses.start(roomListHref)
  end = keepBeside({chat: CHAT, layers: {read: () => PAGES} as unknown as Layers, userId: '@me:x'})
  addresses.open(lake)
})
afterEach(() => end())

const atResult = (href: string, at: string) => changedHref(href, {at})
const inThread = (threadId: string, at: string) => changedHref(search, {threadId, at, isThreadInstead: true})

it('an address says which message a link led to, in the conversation or in a thread that has its place', () => {
  expect(readRoute(atResult(over('search'), '$m/1'))).toMatchObject({at: '$m/1', threadId: '$t', isThreadInstead: false, panel: 'search'})
  expect(readRoute(aroundHref(inThread('$t', '$m'), '$m'))).toMatchObject({around: '$m', at: '$m', threadId: '$t', isThreadInstead: true, panel: 'search', argument: null})
  expect(readRoute(atResult(panelHref(LAKE, 'shared', 'files'), '$m'))).toMatchObject({at: '$m', panel: 'shared', argument: 'files'})
})

it.each([
  ['a thread', thread], ['a page', search], ['a page over a thread', over('about')], ['a result of the search', atResult(search, '$m')], ['one in a thread', inThread('$t', '$m')],
])('a photo over %s leaves that there, and closing it leads back to it', (_, href) => {
  addresses.open(href)
  addresses.open(panelHref(LAKE, 'photo', '$1'))
  expect([now(), hrefBehind()]).toEqual([panelHref(LAKE, 'photo', '$1'), href])
  goInstead(panelHref(LAKE, 'photo', '$2'))
  expect(hrefBehind(), 'also after the next photo').toBe(href)
  addresses.open(panelHref(LAKE, 'forward', '$2'))
  expect(hrefBehind(), 'and under what opened from that').toBe(href)
  close()
  expect([now(), hrefBehind()]).toEqual([href, null])
  addresses.back()
  close()
  expect([now(), addresses.all()]).toEqual([href, [roomListHref, lake, href]])
})

it('“Forward to” that conversation itself leaves it there, without an old message that a link led to', () => {
  addresses.open(aroundHref(atResult(search, '$old'), '$old'))
  addresses.open(panelHref(LAKE, 'forward', '$1'))
  goInstead(lake)
  expect(now()).toBe(search)
})

it('a photo from a list beside the conversation leads back to that, as it was', () => {
  addresses.open(panelHref(LAKE, 'shared', 'files'))
  addresses.open(panelHref(LAKE, 'sharedPhoto', '$1'))
  close('shared')
  expect(now()).toBe(panelHref(LAKE, 'shared', 'files'))
  addresses.open(search)
  addresses.open(panelHref(LAKE, 'sharedPhoto', '$1'))
  close('shared')
  expect(now(), 'though something else was beside it').toBe(panelHref(LAKE, 'shared'))
})

it('without the space for it, closing a photo leads to the conversation', () => {
  window_.isWide = false
  addresses.open(search)
  addresses.open(panelHref(LAKE, 'photo', '$1'))
  expect(hrefBehind()).toBeNull()
  close()
  expect(now()).toBe(lake)
})

it('closing a page brings back the thread under it, however the page opened', () => {
  addresses.open(thread)
  addresses.open(about)
  expect(now()).toBe(over('about'))
  addresses.open(search)
  expect(now(), 'as with ⌘F there').toBe(over('search'))
  close()
  expect(now()).toBe(thread)
  addresses.open(panelHref(LAKE, THREADS))
  expect(now(), 'the list is where one is chosen').toBe(panelHref(LAKE, THREADS))
  window_.isWide = false
  addresses.open(thread)
  addresses.open(search)
  expect(now(), 'as before where it covers the conversation').toBe(search)
})

it('another page stays beside a thread that has the place of the conversation', () => {
  addresses.open(inThread('$t', '$m'))
  addresses.open(over('about'))
  expect(routeNow()).toMatchObject({threadId: '$t', isThreadInstead: true, panel: 'about'})
  close()
  expect(now(), 'and then the thread is beside the conversation').toBe(thread)
})

it('closing a thread that has the place of the conversation leaves the search', () => {
  addresses.open(search)
  addresses.open(inThread('$t', '$m'))
  wayBack(LAKE, '$t', null).fromThread()
  expect([now(), addresses.all()]).toEqual([search, [roomListHref, lake, search]])
  addresses.open(aroundHref(atResult(search, '$old'), '$old'))
  addresses.open(aroundHref(inThread('$t', '$m'), '$old'))
  wayBack(LAKE, '$t', '$old').fromThread()
  expect(now()).toBe(aroundHref(search, '$old'))
})

it('closing the search stays at the result, and going back brings the search back', () => {
  const old = aroundHref(atResult(search, '$old'), '$old')
  addresses.open(search)
  addresses.open(old)
  close()
  expect(now()).toBe(aroundHref(lake, '$old'))
  addresses.back()
  expect(now()).toBe(search)
  addresses.open(old)
  leaveOlderPlace()
  expect(now(), 'the newest messages aren’t at a result').toBe(search)
})

it('closing a thread that a result led to doesn’t bring back the search that was closed before', () => {
  addresses.open(search)
  addresses.open(inThread('$t', '$m'))
  close()
  expect(now()).toBe(thread)
  close()
  expect(now()).toBe(lake)
  addresses.open(search)
  addresses.open(thread)
  close()
  expect(now(), 'though one that the thread only took the place of comes back').toBe(search)
})

it('a notification for a thread that’s in sight leaves the search beside it', () => {
  const result = inThread('$t', '$m')
  addresses.open(search)
  addresses.open(result)
  goWhereTapped({openRoom: LAKE, arrived: '$new', inThread: '$t'})
  expect(now()).toBe(arrivedHref(LAKE, '$new', '$t'))
  goInstead(thread)
  expect([now(), addresses.all()]).toEqual([result, [roomListHref, lake, search, result]])
})

it('what’s open there stays as it is when a page shows something else, and nothing of it is for another conversation', () => {
  const [photos, files] = ['photos', 'files'].map(kind => atResult(panelHref(LAKE, 'shared', kind), '$m'))
  addresses.open(files!)
  goInstead(panelHref(LAKE, 'shared', 'photos'))
  expect(now()).toBe(photos)
  addresses.open(inThread('$t', '$m'))
  addresses.open(panelHref(LAKE, 'about', undefined, '$u'))
  expect(now(), 'another thread, which the page is about').toBe(panelHref(LAKE, 'about', undefined, '$u'))
  addresses.open(panelHref('!work:x', 'photo', '$1'))
  expect(hrefBehind()).toBeNull()
})

it('once there’s no space for it any more, closing a photo leads to the conversation', () => {
  addresses.open(search)
  addresses.open(panelHref(LAKE, 'photo', '$1'))
  window_.isWide = false
  expect(hrefBehind()).toBeNull()
  goInstead(lake)
  expect(now()).toBe(lake)
})

it('a link to where somebody is already takes no second step', () => {
  addresses.open(atResult(search, '$m'))
  const steps = addresses.all()
  addresses.open(messageHref(LAKE, '$m'))
  leaveTo(atResult(search, '$m'))
  expect(addresses.all()).toEqual(steps)
})

it('nor does a second click on what opened a page', () => {
  addresses.open(thread)
  addresses.open(about)
  addresses.open(about)
  expect(addresses.all()).toEqual([roomListHref, lake, thread, over('about')])
})

it.each([['search', search], ['thread', thread]])('a notification about the conversation that’s open leaves the %s there, in no step of its own', (_, href) => {
  addresses.open(href)
  goWhereTapped({openRoom: LAKE, arrived: '$new', inThread: null})
  expect(now()).toBe(arrivedHref(LAKE, '$new'))
  goInstead(lake)
  expect([now(), addresses.all()]).toEqual([href, [roomListHref, lake, href]])
})

it('only what’s beside the conversation comes back with it, not the message that a link led to', () => {
  const work = roomHref('!work:x')
  for (const [href, left] of [[atResult(over('search'), '$m'), over('search')], [inThread('$t', '$m'), search]]) {
    addresses.open(href)
    addresses.open(work)
    addresses.open(lake)
    expect(now()).toBe(left)
  }
})

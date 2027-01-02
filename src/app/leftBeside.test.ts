import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createAddresses} from './addresses.testing'
import type {Panel} from './extensionPoints'
import type {Layers} from './extensions/layers'
import {leaveSide, wayBack} from './leave'
import {forgetLeftBeside, keepBeside} from './leftBeside'
import {aroundHref, arrivedHref, goExactly, goInstead, goWhereTapped, hasComeBack, hasJustComeBack, messageHref, panelHref, readRoute, roomHref, roomListHref, routeBefore, routeNow, screenHref, takeLeftBeside, threadHref, THREADS, writeHref} from './route'

const window_ = vi.hoisted(() => ({isWide: true, listeners: new Set<() => void>()}))
vi.mock('./beside', () => ({hasRoomBeside: () => window_.isWide, watchRoomBeside: (listener: () => void) => (window_.listeners.add(listener), () => window_.listeners.delete(listener))}))
const resize = (isWide: boolean) => {
  window_.isWide = isWide
  window_.listeners.forEach(listener => listener())
}

const [LAKE, WORK] = ['!lake:x', '!work:x']
const [lake, work, thread] = [roomHref(LAKE), roomHref(WORK), threadHref(LAKE, '$t')]
const addresses = createAddresses()
const now = () => location.hash

/** What a thread has, by its first message, as far as it's loaded. */
let messages: Record<string, Pick<Message, 'kind'>[]>
let pages: Panel[]
let rooms: Record<string, {invited: boolean}>
let isReady: boolean
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())
const chat = (): ChatApi => standIn({
  ready: () => isReady, subscribe: listener => (listeners.add(listener), () => listeners.delete(listener)),
  room: roomId => rooms[roomId] ?? null,
  threads: {in: (_, threadId) => standIn({messages: () => (messages[threadId] ?? []) as Message[]})},
})
const layers = {read: () => pages} as unknown as Layers
let end = () => {}
const start = (userId = '@me:x') => { end = keepBeside({chat: chat(), layers, userId}) }
/** Closes achat and opens it again there. */
const openAgain = (href: string = roomListHref, userId?: string) => {
  end()
  addresses.start(href)
  start(userId)
}

const page = (id: string, more: Partial<Panel> = {}): Panel => ({id, title: id, beside: true, Component: () => null, ...more})
beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(1e6)
  localStorage.clear()
  window_.isWide = true
  messages = {}
  pages = [page(THREADS), page('about'), page('search'), page('photo', {beside: false})]
  rooms = {[LAKE]: {invited: false}, [WORK]: {invited: false}}
  isReady = true
  addresses.start(roomListHref)
  start()
})
afterEach(() => end())

it.each([
  ['a thread', thread],
  ['the list of threads', panelHref(LAKE, THREADS)],
  ['a page over a thread, about something', panelHref(LAKE, 'about', 'some/thing', '$t')],
])('%s is there again for whoever comes back, and going back is one step for each thing they did', (_, href) => {
  addresses.open(lake)
  addresses.open(href)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(href)
  expect(addresses.all()).toEqual([roomListHref, lake, href, work, href])
  addresses.back()
  expect(now()).toBe(work)
  addresses.back()
  expect(now()).toBe(href)
  addresses.back()
  expect(now(), 'which is how it was before, and stays').toBe(lake)
})

it('is known at once, before the browser tells of the new address', () => {
  addresses.open(thread)
  addresses.open(work)
  history.replaceState(null, '', lake)
  expect([routeNow().threadId, hasComeBack()]).toEqual(['$t', true])
})

it('is there again after achat was closed, for the same person only', () => {
  addresses.open(thread)
  openAgain()
  addresses.open(lake)
  expect(now()).toBe(thread)
  openAgain(lake)
  expect(now(), 'also if achat opens there').toBe(thread)
  openAgain(lake, '@other:x')
  expect(now()).toBe(lake)
})

it('is forgotten on signing out', async () => {
  addresses.open(thread)
  await forgetLeftBeside()
  expect(localStorage).toHaveLength(0)
  openAgain(lake)
  expect(now()).toBe(lake)
})

it.each([
  ['its button', () => wayBack(LAKE, '$t', null).fromThread()],
  ['the icon that closes everything', () => leaveSide()],
  ['a link to the conversation in the conversation itself', () => addresses.open(lake)],
])('closed by %s, it stays closed', (_, close) => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(thread)
  close()
  expect(now()).toBe(lake)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(lake)
})

it('going back after closing it leads to where they came from', () => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(lake)
  wayBack(LAKE, '$t', null).fromThread()
  expect(addresses.all()).toEqual([roomListHref, thread, work, lake])
  addresses.back()
  expect(now()).toBe(work)
})

it('covers nothing in a narrow window, which doesn’t make it forgotten, nor does closing it there, where it was in the way', () => {
  addresses.open(thread)
  resize(false)
  expect(now()).toBe(thread)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(lake)
  addresses.open(thread)
  wayBack(LAKE, '$t', null).fromThread()
  expect(now()).toBe(lake)
  const entries = addresses.all()
  resize(true)
  expect(now()).toBe(thread)
  expect(addresses.all()).toEqual([...entries.slice(0, -1), thread])
})

it('what was opened in a narrow window is noted once it’s beside', () => {
  resize(false)
  addresses.open(thread)
  addresses.open(work)
  resize(true)
  addresses.open(lake)
  expect(now()).toBe(lake)
  resize(false)
  addresses.open(thread)
  resize(true)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(thread)
})

it('a page that covers everything takes nothing away, and doesn’t come back itself', () => {
  addresses.open(thread)
  addresses.open(panelHref(LAKE, 'photo', '$1', '$t'))
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(thread)
  addresses.open(panelHref(LAKE, 'search'))
  addresses.open(panelHref(LAKE, 'photo', '$1'))
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(panelHref(LAKE, 'search', undefined, '$t'))
})

it.each([
  ['to a message', messageHref(LAKE, '$m'), roomHref(LAKE), thread],
  ['to where a message arrived', arrivedHref(LAKE, '$m'), roomHref(LAKE), thread],
  ['to write there', writeHref(LAKE, null, '$m'), roomHref(LAKE), thread],
  ['to an old message', messageHref(LAKE, '$m'), aroundHref(roomHref(LAKE), '$m'), aroundHref(thread, '$m')],
  ['into another thread', messageHref(LAKE, '$m'), threadHref(LAKE, '$u'), threadHref(LAKE, '$u')],
])('a link from elsewhere that leads on %s goes there, beside what was open', (_, link, to, then) => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(link)
  expect(now()).toBe(link)
  goInstead(to)
  expect(now()).toBe(then)
  expect(addresses.all()).toEqual([roomListHref, thread, work, then])
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(readRoute(then).threadId === '$u' ? then : thread)
})

it('so does a tapped notification, also one after the other', () => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(arrivedHref(LAKE, '$1'))
  goWhereTapped({openRoom: LAKE, arrived: '$2'})
  goInstead(lake)
  expect(addresses.all()).toEqual([roomListHref, thread, work, thread])
})

it('in the conversation itself such a link leaves what’s beside it, too, unless there’s no space for that', () => {
  const search = panelHref(LAKE, 'search')
  addresses.open(search)
  addresses.open(messageHref(LAKE, '$m'))
  goInstead(lake)
  expect([now(), hasComeBack()]).toEqual([search, false])
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(search)
  resize(false)
  addresses.open(search)
  addresses.open(messageHref(LAKE, '$m'))
  goInstead(lake)
  expect(now()).toBe(lake)
})

it('takes the place of a screen in the same way, such as after joining', () => {
  addresses.open(thread)
  addresses.open(screenHref('join', 'x'))
  goInstead(lake)
  expect(addresses.all()).toEqual([roomListHref, thread, thread])
})

it('an older place is under it, and that isn’t remembered', () => {
  addresses.open(aroundHref(thread, '$old'))
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(thread)
})

it('a thread of which only a deleted message is left doesn’t come back, and one with replies does', () => {
  addresses.open(thread)
  addresses.open(work)
  messages.$t = [{kind: 'deleted'}, {kind: 'm.text'}]
  addresses.open(lake)
  expect(now()).toBe(thread)
  addresses.open(work)
  messages.$t = [{kind: 'deleted'}]
  addresses.open(lake)
  expect(now()).toBe(lake)
})

it.each([['alone', thread, lake], ['under a page', panelHref(LAKE, 'about', undefined, '$t'), panelHref(LAKE, 'about')]])('if that’s known only once it’s loaded, it goes then: %s', (_, href, without) => {
  addresses.open(href)
  openAgain()
  addresses.open(lake)
  changed()
  expect(now()).toBe(href)
  messages.$t = [{kind: 'deleted'}]
  changed()
  expect(now()).toBe(without)
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(without)
})

it('a thread that somebody opened stays when its message is deleted', () => {
  addresses.open(thread)
  messages.$t = [{kind: 'deleted'}]
  changed()
  expect(now()).toBe(thread)
})

it('a page that isn’t there doesn’t come back, and does once its extension is', () => {
  const all = pages
  addresses.open(panelHref(LAKE, 'about', undefined, '$t'))
  addresses.open(work)
  pages = []
  addresses.open(lake)
  expect(now(), 'the thread under it is').toBe(thread)
  addresses.open(panelHref(WORK, 'about'))
  pages = all
  addresses.open(panelHref(WORK, 'search'))
  pages = []
  openAgain()
  addresses.open(work)
  expect(now()).toBe(work)
  pages = all
  addresses.open(lake)
  addresses.open(work)
  expect(now()).toBe(panelHref(WORK, 'search'))
})

it.each([['was left', () => { delete rooms[LAKE] }], ['invites anew', () => { rooms[LAKE] = {invited: true} }]])('nothing comes back beside a conversation that %s', (_, change) => {
  addresses.open(thread)
  addresses.open(work)
  change()
  addresses.open(lake)
  expect(now()).toBe(lake)
})

it('comes back while achat doesn’t know its rooms yet', () => {
  addresses.open(thread)
  ;[isReady, rooms] = [false, {}]
  openAgain(lake)
  expect(now()).toBe(thread)
})

it('only what came back by itself leaves the focus to the conversation', () => {
  addresses.open(thread)
  expect(hasComeBack()).toBe(false)
  addresses.open(work)
  addresses.open(lake)
  expect(hasComeBack()).toBe(true)
  goExactly(aroundHref(thread, '$old'))
  expect(hasComeBack(), 'under it the conversation can change').toBe(true)
  addresses.open(threadHref(LAKE, '$u'))
  expect(hasComeBack()).toBe(false)
  addresses.back()
  goExactly(panelHref(LAKE, THREADS))
  expect(hasComeBack(), 'opened in its place').toBe(false)
})

it('keeps only the last 200, and works when nothing can be kept', () => {
  for (let i = 0; i <= 200; i++) {
    rooms[`!${i}:x`] = {invited: false}
    addresses.open(threadHref(`!${i}:x`, '$t'))
  }
  addresses.open(roomHref('!0:x'))
  expect(routeNow().threadId).toBeNull()
  addresses.open(roomHref('!1:x'))
  expect(routeNow().threadId).toBe('$t')
  localStorage.setItem('achat.beside @me:x', '{"what":1}')
  addresses.open(lake)
  expect(now()).toBe(lake)
})

it('what nobody has used goes when the window gets narrow, or it would cover the conversation, and is back once it’s wide', () => {
  addresses.open(aroundHref(thread, '$old'))
  addresses.open(work)
  addresses.open(aroundHref(lake, '$old'))
  expect([now(), hasComeBack()]).toEqual([aroundHref(thread, '$old'), true])
  const entries = addresses.all().length
  resize(false)
  expect(now()).toBe(aroundHref(lake, '$old'))
  resize(true)
  expect(now()).toBe(aroundHref(thread, '$old'))
  expect(addresses.all()).toHaveLength(entries)
  addresses.open(work)
  resize(false)
  addresses.back()
  expect(now(), 'nor does going back cover it').toBe(aroundHref(lake, '$old'))
})

it('what somebody has used since is as if they had opened it', () => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(lake)
  takeLeftBeside()
  expect([now(), hasComeBack(), routeBefore().roomId]).toEqual([thread, false, WORK])
  resize(false)
  expect(now()).toBe(thread)
})

it('an older place in the same conversation leaves what came back as it was', () => {
  addresses.open(thread)
  addresses.open(work)
  addresses.open(lake)
  addresses.open(aroundHref(thread, '$old'))
  expect(hasComeBack()).toBe(true)
  takeLeftBeside()
  addresses.open(aroundHref(thread, '$older'))
  expect(hasComeBack()).toBe(false)
})

it('knows where somebody came from also before the browser tells of the address', () => {
  addresses.open(panelHref(LAKE, 'search'))
  addresses.open(messageHref(LAKE, '$m'), true)
  goInstead(lake)
  expect(now(), 'from the conversation itself').toBe(panelHref(LAKE, 'search'))
  addresses.open(thread)
  addresses.open(work)
  addresses.open(writeHref(LAKE, null, '$m'), true)
  goInstead(lake)
  expect([now(), hasComeBack(), routeBefore().roomId], 'from elsewhere').toEqual([thread, true, WORK])
})

it('the second half of a double click is known for a moment', () => {
  addresses.open(thread)
  expect(hasJustComeBack(1e6)).toBe(false)
  addresses.open(work)
  addresses.open(lake)
  expect([1e6 + 399, 1e6 + 400].map(hasJustComeBack)).toEqual([true, false])
})

it('a page whose extension starts late isn’t forgotten, also if the thread under it came back', () => {
  const all = pages
  const both = panelHref(LAKE, 'about', undefined, '$t')
  addresses.open(both)
  pages = []
  openAgain()
  addresses.open(lake)
  expect(now()).toBe(thread)
  pages = all
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(both)
  addresses.open(threadHref(LAKE, '$u'))
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(threadHref(LAKE, '$u'))
})

it('isn’t forgotten in a conversation that achat doesn’t know yet, though it knows others', () => {
  addresses.open(thread)
  const all = rooms
  rooms = {[WORK]: {invited: false}}
  openAgain(lake)
  expect(now()).toBe(lake)
  rooms = all
  addresses.open(work)
  addresses.open(lake)
  expect(now()).toBe(thread)
})

it('nothing comes back once somebody has signed out', () => {
  addresses.open(thread)
  addresses.open(work)
  end()
  addresses.open(lake)
  expect(now()).toBe(lake)
  addresses.open(threadHref(LAKE, '$u'))
  expect(JSON.parse(localStorage.getItem('achat.beside @me:x')!), 'nor is anything noted').toEqual([thread])
})

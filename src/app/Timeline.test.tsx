import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Happening, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {GO_TO_NEWEST} from './shortcuts/focus'
import {happeningWordsFacet} from './extensionPoints'
import {PATIENCE_MS} from './opening'
import {roomHref} from './route'
import {TOP_GAP_PX} from './steadyScroll'
import {Timeline} from './Timeline'

const line = (i: number) => ({
  id: `${i}`, eventId: `$${i}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: i, mine: false, kind: 'm.text', body: `line ${i}`,
  caption: null, content: {}, status: 'sent', reactions: [], seenBy: [],
}) as unknown as Message
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(from + i))
let messages: Message[]
let happenings: Happening[]
let version = 0
let missed: PromiseWithResolvers<boolean> | null
let [markedUnread, isLive] = [false, true]
let firstUnreadId: string | null
const markRead = vi.fn<ChatApi['reading']['markRead']>(async () => {})
let place = Promise.withResolvers<string>()
let roomBefore: string | null
let [isCutOff, isBehind] = [false, false]
const listeners = new Set<() => void>()
const load = (now: Message[]) => act(async () => {
  messages = now
  version++
  listeners.forEach(listener => listener())
})
const chat = standIn({
  live: () => isLive,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, identities: {others: () => null},
  messages: () => messages,
  happenings: () => happenings,
  room: () => ({unread: 0, markedUnread}),
  replaced: {before: () => roomBefore},
  history: {hasOlder: () => false, isBehind: () => isBehind, isCutOff: () => isCutOff, isHeldUp: () => false, hasNewer: () => false, loadBackTo: () => place.promise},
  reading: {position: async () => `${Math.random()}`, firstUnread: async () => firstUnreadId, missed: () => missed && missed.promise, markRead},
})

const open = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Timeline roomId="!r" covered={false} /></AppProvider>))
const firstUnread = () => page.querySelector('.unread-line')?.nextElementSibling?.getAttribute('data-event')

const runtime = resolveFacetRuntimeSync([happeningWordsFacet.of({id: 'named', say: () => ['Ada named the chat']})])
let page: HTMLElement
let root: Root
const tell = (type: string) => act(async () => void page.querySelector('.timeline')?.dispatchEvent(new Event(type, {bubbles: true})))
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  messages = lines(0, 500)
  happenings = []
  missed = null
  roomBefore = null
  ;[markedUnread, isLive, isCutOff, isBehind] = [false, true, false, false]
  firstUnreadId = '$200'
  markRead.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await tell('pointercancel')
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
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

/** Gives everything a size, which nothing has without a browser. `edge` is how far down the conversation begins. */
const layOut = ({line = 0, edge = () => 0}: {line?: number; edge?: () => number} = {}) => {
  const [height, view] = [50, 500]
  const rows = () => [...page.querySelectorAll('.message')]
  const lineAbove = (row: Element) => {
    const first = page.querySelector('.unread-line')?.nextElementSibling
    return first && rows().indexOf(first) <= rows().indexOf(row) ? line : 0
  }
  const topOf = (row: Element) => edge() + rows().indexOf(row) * height + lineAbove(row) - page.querySelector('.timeline')!.scrollTop
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => rows().length * height + (page.querySelector('.unread-line') ? line : 0))
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(view)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.unread-line')) return new DOMRect(0, topOf(this.nextElementSibling!) - line, 300, line)
    return this.matches('.message') ? new DOMRect(0, topOf(this), 300, height) : new DOMRect(0, edge(), 300, view)
  })
  return {height, view, rows, topOf}
}

const readFurtherUp = async ({rows, topOf}: Pick<ReturnType<typeof layOut>, 'rows' | 'topOf'>) => {
  const scroller = page.querySelector('.timeline')!
  await act(async () => {
    scroller.scrollTop = 1000
    scroller.dispatchEvent(new Event('scroll', {bubbles: true}))
  })
  const read = rows().find(row => topOf(row) >= 0)!.getAttribute('data-event')!
  const whereItIs = () => topOf(page.querySelector(`[data-event="${read}"]`)!)
  return {read, whereItIs, before: whereItIs()}
}

it.each([false, true])('goes back to a place that’s found late, unless something was sent meanwhile: %s', async isSent => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const {height, view, rows, topOf} = layOut()
  await open()
  const {read, whereItIs, before} = await readFurtherUp({rows, topOf})

  await load(lines(900, 960))
  expect(page.querySelector('[data-opening]')).not.toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
  expect(page.querySelector('[data-opening]')).toBeNull()
  // A recording goes out when a finger is lifted that was put down long before.
  const sent = isSent ? [{...line(960), sentAt: Date.now(), mine: true, status: 'sending'} as Message] : []
  await load([...lines(900, 960), ...sent])
  await load([...lines(0, 960), ...sent])
  await act(async () => place.resolve(read.slice(1)))
  if (isSent) expect(topOf(rows().at(-1)!)).toBe(view - height)
  else expect(whereItIs()).toBe(before)
})

/** What happens when the connection goes just as the list has started over. `fail` is the page with their place. */
const breaksOff = {
  cutOff: async () => {
    ;[missed, isLive] = [Promise.withResolvers(), false]
    await load(messages)
  },
  startOver: () => load(lines(900, 960)),
  startOverAgain: () => load(lines(1500, 1560)),
  fail: async () => {
    const failed = place
    place = Promise.withResolvers()
    await act(async () => failed.reject(new Error('There’s no connection to the server.')))
  },
  connect: async () => {
    isLive = true
    await load(messages)
    await act(async () => void dispatchEvent(new Event('online')))
  },
  hear: () => act(async () => missed!.resolve(true)),
  /** With a connection, more came at once than one answer brings. */
  fallBehind: async () => {
    ;[isBehind, missed] = [true, Promise.withResolvers()]
    await load(lines(1500, 1560))
    isBehind = false
  },
}
const ORDERS: (keyof typeof breaksOff)[][] = [
  ['cutOff', 'startOver', 'fail', 'connect', 'hear'],
  ['startOver', 'cutOff', 'fail', 'connect', 'hear'],
  ['startOver', 'fail', 'cutOff', 'connect', 'hear'],
  ['cutOff', 'startOver', 'connect', 'fail', 'hear'],
  ['cutOff', 'startOver', 'connect', 'hear', 'fail'],
  ['startOver', 'fail', 'cutOff', 'startOverAgain', 'connect', 'hear'],
  ['cutOff', 'startOver', 'fail', 'startOverAgain', 'connect', 'hear'],
  ['cutOff', 'startOver', 'fail', 'connect', 'startOverAgain', 'hear'],
  ['startOver', 'fail', 'fallBehind', 'hear'],
]
it.each(ORDERS.flatMap(steps => [[steps, 'after'], [steps, 'before']] as const))('goes back to where they were reading although the connection went while that was loading: %j, and that’s found %s the first unread message', async (steps, found) => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const {rows, topOf} = layOut()
  await open()
  const {read, whereItIs, before} = await readFurtherUp({rows, topOf})
  const unread = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValue(unread.promise)
  for (const step of steps) await breaksOff[step]()
  await act(() => vi.advanceTimersByTimeAsync(6000))
  await load(lines(0, 1560))
  const finds = [() => unread.resolve('$500'), () => place.resolve(read.slice(1))]
  for (const find of found === 'after' ? finds : finds.toReversed()) await act(async () => find())
  expect(whereItIs()).toBe(before)
})

it('goes back to where they were reading although the list starts over just when that was found, with new ids for all', async () => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const laid = layOut()
  await open()
  const {read, whereItIs, before} = await readFurtherUp(laid)
  firstUnreadId = '$500'
  for (const step of ['cutOff', 'startOver', 'fail', 'connect', 'hear'] as const) await breaksOff[step]()
  const [found, anew] = [place, (from: number, to: number) => lines(from, to).map(one => ({...one, id: `anew ${one.id}`}))]
  place = Promise.withResolvers()
  await act(async () => found.resolve(read.slice(1)))
  await load(anew(1500, 1560))
  await load(anew(0, 1560))
  await act(async () => place.resolve(`anew ${read.slice(1)}`))
  expect(whereItIs()).toBe(before)
})

it.each([['comes, a little below the edge', 0, 40], ['goes, where it was on the page', 40, 0]])('opens with the line a little below the edge, and keeps it, once a notice above %s', async (_, before, after) => {
  let edge = before
  layOut({line: 30, edge: () => edge})
  await open()
  const lineTop = () => page.querySelector('.unread-line')!.getBoundingClientRect().top
  expect(lineTop()).toBe(before + TOP_GAP_PX)
  edge = after
  await load([...messages])
  expect(lineTop()).toBe(40 + TOP_GAP_PX)
})

it.each([['further down', '$470'], ['further up', '$420']])('goes on from the line to the first unread message when that turns out to be %s, also once a notice above has gone', async (_, first) => {
  let edge = 40
  layOut({line: 30, edge: () => edge})
  ;[missed, firstUnreadId] = [Promise.withResolvers(), '$450']
  await open()
  const fromEdge = () => page.querySelector('.unread-line')!.getBoundingClientRect().top - edge
  expect(fromEdge()).toBe(TOP_GAP_PX)
  edge = 0
  await load([...messages])
  firstUnreadId = first
  await act(async () => missed!.resolve(true))
  expect(firstUnread()).toBe(first)
  expect(fromEdge()).toBe(TOP_GAP_PX)
})

it('stays at the message where the line was when that goes further up, for somebody who touched the chat meanwhile', async () => {
  vi.useFakeTimers()
  const {rows, topOf} = layOut()
  firstUnreadId = '$450'
  await open()
  const topOfThat = () => topOf(rows().find(row => row.getAttribute('data-event') === '$450')!)
  expect(topOfThat()).toBe(TOP_GAP_PX)
  ;[isBehind, missed, firstUnreadId] = [true, Promise.withResolvers(), '$420']
  await load([...messages])
  await tell('pointerdown')
  await tell('pointercancel')
  const whole = missed
  ;[isBehind, missed] = [false, null] // by then the chat knows of nothing missing any more
  await act(async () => whole!.resolve(true))
  await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(firstUnread()).toBe('$420')
  expect(topOfThat()).toBe(TOP_GAP_PX)
})

it.each([['stays at the newest message for somebody who has just gone there', true], ['goes to the first missed message for somebody who has done nothing', false]])('%s, when achat hears late that this was all they had missed', async (_, hasTapped) => {
  vi.useFakeTimers()
  const {rows, topOf, view, height} = layOut()
  firstUnreadId = null
  await open()
  await breaksOff.cutOff()
  isBehind = true
  await breaksOff.startOver()
  const unread = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValue(unread.promise)
  const isAtEnd = (when: string) => expect(topOf(rows().at(-1)!), when).toBe(view - height)
  if (hasTapped) {
    await tell('pointerdown')
    await tell('pointercancel')
    await act(async () => void page.querySelector('.timeline')!.dispatchEvent(new Event(GO_TO_NEWEST)))
    isAtEnd('after the tap')
  }
  // Nothing is missing any more, which the page hears only with the next news. And it isn't taken for connected yet, so whoever asks gets another promise.
  const [whole, again] = [missed!, Promise.withResolvers<boolean>()]
  ;[isBehind, missed] = [false, again]
  await act(async () => whole.resolve(true))
  isLive = true
  await load([...messages])
  await act(async () => again.resolve(false))
  await act(async () => unread.resolve('$910'))
  await act(() => vi.advanceTimersByTimeAsync(2000))
  if (hasTapped) return isAtEnd('once the first unread one is found')
  expect(firstUnread()).toBe('$910')
  expect(page.querySelector('.unread-line')!.getBoundingClientRect().top).toBe(TOP_GAP_PX)
})

const isAtLine = () => expect(page.querySelector('.unread-line')!.getBoundingClientRect().top).toBe(TOP_GAP_PX)

it.each([['all of it was read elsewhere', null], ['the first unread one is near the end', '$955']])('doesn’t lead somebody back up who was at the end, when %s', async (_, first) => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const {rows, topOf} = layOut()
  firstUnreadId = null
  await open()
  const onTop = () => rows().find(row => topOf(row) >= 0)!.getAttribute('data-event')
  for (const step of ['cutOff', 'startOver', 'fail'] as const) await breaksOff[step]()
  firstUnreadId = first
  for (const step of ['connect', 'hear'] as const) await breaksOff[step]()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  await load(lines(0, 960))
  const before = onTop()
  await act(async () => place.resolve('499'))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(onTop()).toBe(before)
})

it.each<[string, (keyof typeof breaksOff)[], number]>([
  ['and the connection is gone for a moment', ['cutOff'], 3000],
  ['and the connection is gone for long', ['cutOff'], 60_000],
  ['and the connection is there all the time', [], 0],
])('goes to the first message that was missed when the list starts over once more and the place is never found, %s', async (_, steps, ms) => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const laid = layOut()
  firstUnreadId = null
  await open()
  await readFurtherUp(laid)
  for (const step of ['startOver', 'fail', ...steps] as const) await breaksOff[step]()
  await act(() => vi.advanceTimersByTimeAsync(ms))
  firstUnreadId = '$960'
  for (const step of steps.length ? ['startOverAgain', 'connect', 'hear'] as const : ['fallBehind', 'hear'] as const) await breaksOff[step]()
  missed = null
  await load(lines(0, 1560))
  await act(() => vi.advanceTimersByTimeAsync(20_000))
  isAtLine()
})

it.each([['far up', '$500'], ['so near the end that all of them fit', '$555']])('goes to the first message that was missed, %s, and not back to where they were, when one page brings both', async (_, first) => {
  place = Promise.withResolvers()
  const {rows, topOf} = layOut()
  firstUnreadId = null
  await open()
  const search = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValue(search.promise)
  ;[missed, isLive] = [Promise.withResolvers(), false]
  await load(messages)
  isLive = true
  await load(lines(540, 560)) // as many as one sync brings
  await act(async () => missed!.resolve(true))
  await act(async () => {
    messages = lines(0, 560)
    version++
    listeners.forEach(listener => listener())
    search.resolve(first)
    place.resolve('490')
  })
  expect(firstUnread()).toBe(first)
  const at = topOf(rows().find(row => row.getAttribute('data-event') === first)!)
  if (first === '$500') expect(at).toBe(TOP_GAP_PX)
  else expect(at >= 0 && at < page.querySelector('.timeline')!.clientHeight, `on the screen, not at ${at}`).toBe(true)
})

it('stays where they were for who had begun to write before any of what they missed came, with the line just below, and takes nothing of it for read', async () => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const {height, view, topOf} = layOut({line: 30})
  ;[missed, isLive, firstUnreadId] = [Promise.withResolvers(), false, null]
  await open() // from what's stored
  await act(async () => void dispatchEvent(new Event('input')))
  isLive = true
  await load(lines(520, 540)) // more than one answer brings
  await load(lines(0, 540))
  await act(async () => place.resolve('499'))
  firstUnreadId = '$500'
  await act(async () => missed!.resolve(true))
  for (const type of ['pointerdown', 'pointercancel']) await tell(type)
  await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(firstUnread()).toBe('$500')
  expect(topOf(page.querySelector('[data-event="$499"]')!)).toBe(view - height)
  expect(markRead.mock.calls.filter(([, upTo]) => upTo?.eventId !== '$499')).toEqual([])
})

it('counts as read what was there when they sent something, also when the word that this is all comes after that', async () => {
  layOut()
  missed = Promise.withResolvers()
  await open()
  await load([...messages, {...line(500), sentAt: Date.now(), mine: true, status: 'sending', eventId: null} as Message])
  expect(markRead).not.toHaveBeenCalled()
  await act(async () => missed!.resolve(true))
  expect(firstUnread()).toBe('$200')
  expect(markRead).toHaveBeenCalled()
})

it.each<[string, object, boolean, string[]]>([
  ['was on its way before they came', {sentAt: 500}, true, ['$207']],
  ['is an extension’s answer, which leads past them', {kind: 'm.notice'}, false, []],
])('counts only what’s on the screen as read after a message of theirs that %s', async (_, how, isThere, read) => {
  layOut()
  missed = Promise.withResolvers()
  const theirs = {...line(500), sentAt: Date.now() + 1000, mine: true, status: 'sending', eventId: null, ...how} as Message
  if (isThere) messages = [...messages, theirs]
  await open()
  if (!isThere) await load([...messages, theirs])
  await act(async () => missed!.resolve(true))
  expect(firstUnread()).toBe('$200')
  expect(markRead.mock.calls.map(([, upTo]) => upTo?.eventId)).toEqual(read)
})

it.each([['an extension’s answer', {kind: 'm.notice'}, []], ['what they write', {}, ['all']]])('%s leads to the end, and says that they’re done with the rest only if it’s theirs', async (_, how, read) => {
  vi.useFakeTimers()
  layOut()
  await open()
  markRead.mockClear()
  await load([...messages, {...line(500), sentAt: Date.now(), mine: true, status: 'sending', eventId: null, ...how} as Message])
  await tell('pointerdown')
  await tell('pointerup')
  await act(() => vi.advanceTimersByTimeAsync(700))
  expect([...new Set(markRead.mock.calls.map(([, upTo]) => upTo?.eventId ?? 'all'))]).toEqual(read)
})

it('what goes out while the page is hidden doesn’t say that they’re done with what came meanwhile', async () => {
  vi.useFakeTimers()
  layOut()
  let state: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
  const turn = (now: typeof state) => act(async () => {
    state = now
    document.dispatchEvent(new Event('visibilitychange'))
  })
  firstUnreadId = null
  await open()
  markRead.mockClear()
  missed = Promise.withResolvers()
  await turn('hidden')
  firstUnreadId = '$500'
  await load(lines(0, 540))
  await load([...lines(0, 540), {...line(540), sentAt: Date.now(), mine: true, status: 'sending', eventId: null} as Message])
  await turn('visible')
  await act(async () => missed!.resolve(true))
  await tell('pointerdown')
  await tell('pointerup')
  await act(() => vi.advanceTimersByTimeAsync(700))
  expect(markRead).not.toHaveBeenCalled()
})

const own = (): Message => ({...line(500), sentAt: Date.now(), mine: true, status: 'sending', eventId: null}) as Message
it.each<[string, () => Promise<void>, () => Promise<void>]>([
  ['it isn’t known yet where the unread ones begin', async () => {
    const known = Promise.withResolvers<void>()
    vi.spyOn(chat.reading, 'firstUnread').mockImplementationOnce(() => known.promise.then(() => firstUnreadId))
    await open()
    settleIt = known.resolve
  }, async () => settleIt()],
  ['there’s no connection', async () => {
    await open()
    isLive = false
    await load(messages)
  }, async () => {}],
  ['it isn’t known yet what they missed without one', async () => {
    await open()
    missed = Promise.withResolvers()
    isLive = false
    await load(messages)
    isLive = true
    await load(messages)
  }, async () => missed!.resolve(false)],
])('what somebody sends while %s doesn’t say that they’re done with what they jumped over', async (_, before, after) => {
  vi.useFakeTimers()
  layOut()
  await before()
  markRead.mockClear()
  await load([...messages, own()])
  await act(after)
  await tell('pointerdown')
  await tell('pointerup')
  await act(() => vi.advanceTimersByTimeAsync(700))
  expect(markRead.mock.calls.filter(([, upTo]) => !upTo)).toEqual([])
})
let settleIt = () => {}

it('goes to what they sent before the conversation had loaded', async () => {
  const {rows, topOf, view, height} = layOut()
  const before = messages
  messages = []
  await open()
  await load([...before, {...line(500), sentAt: Date.now(), mine: true, status: 'sending', eventId: null} as Message])
  expect(topOf(rows().at(-1)!)).toBe(view - height)
  expect(markRead, 'nobody has seen the others yet').not.toHaveBeenCalled()
})

it('doesn’t take one from before for that, though it comes with the rest only then', async () => {
  const {rows, topOf, view} = layOut()
  const before = messages
  messages = []
  await open()
  await load([...before, {...line(500), mine: true, status: 'sending', eventId: null} as Message])
  expect(topOf(rows().at(-1)!)).toBeGreaterThan(view)
})

it('counts only what’s on the screen as read of what came while they were away, also when their message goes out by itself', async () => {
  layOut()
  firstUnreadId = null
  const waiting = {...line(500), sentAt: Date.now() + 1000, mine: true, status: 'waiting', eventId: null} as Message
  await open()
  await load([...lines(0, 500), waiting])
  markRead.mockClear()
  missed = Promise.withResolvers()
  isLive = false
  await load(messages)
  firstUnreadId = '$501'
  await load([...lines(0, 500), ...lines(501, 541), {...waiting, status: 'sending'} as Message])
  isLive = true
  await load(messages)
  await act(async () => missed!.resolve(true))
  expect(markRead.mock.calls.map(([, upTo]) => upTo?.eventId)).toEqual(['$508'])
})

it('doesn’t go on loading for ever if their own messages, which the screen was full of, are sent when the list starts over', async () => {
  vi.useFakeTimers()
  layOut()
  vi.spyOn(chat.history, 'loadBackTo').mockImplementation(async (_, id) => id.slice(1))
  firstUnreadId = null
  const own = (isSent: boolean) => Array.from({length: 12}, (_, i) => ({...line(i), id: `own${i}`, mine: true, eventId: isSent ? `$own${i}` : null, status: isSent ? 'sent' : 'waiting'}) as unknown as Message)
  messages = [...lines(0, 500), ...own(false)]
  await open()
  const search = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValue(search.promise)
  ;[missed, isLive] = [Promise.withResolvers(), false]
  await load(messages)
  isLive = true
  await load([...messages])
  await act(async () => missed!.resolve(true))
  await tell('pointerdown')
  await tell('pointerup')
  await act(() => vi.advanceTimersByTimeAsync(2000))
  await act(async () => {
    messages = [...lines(900, 920), ...own(true)]
    version++
    listeners.forEach(listener => listener())
    search.resolve('$905')
  })
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(page.querySelector('[data-opening]')).toBeNull()
})

const touch = () => tell('pointerdown')
/** Together with a message, as when a phone that was away hears of both. */
const mark = () => {
  markRead.mockClear()
  markedUnread = true
  return load(lines(0, 501))
}

it('keeps the place when a message comes above it just after somebody scrolled far, before the browser tells of that', async () => {
  firstUnreadId = null
  let top = 0
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('.timeline')) return new DOMRect(0, 0, 300, 400)
    const all = [...page.querySelectorAll<HTMLElement>('.message')]
    return new DOMRect(0, all.indexOf(this) * 100 - top, 300, 100)
  })
  await open()
  const scroller = page.querySelector('.timeline')!
  const rows = () => page.querySelectorAll('.message').length
  Object.defineProperties(scroller, {clientHeight: {value: 400}, scrollHeight: {get: () => rows() * 100}, scrollTop: {get: () => top, set: (to: number) => { top = to }}})
  await load([...messages]) // now it knows the sizes
  top = 1000
  await tell('scroll')
  top = 3000
  const first = () => [...page.querySelectorAll<HTMLElement>('.message')].find(row => row.getBoundingClientRect().top === 0)?.dataset.event
  const before = first()
  expect(before).toBeDefined()
  const at = messages.findIndex(({eventId}) => eventId === before) - 5
  await load([...messages.slice(0, at), line(1000), ...messages.slice(at)])
  expect(first()).toBe(before)
})

it.each<[string | null, string]>([[null, 'does something in it'], ['$200', 'has read it from there']])('leaves an open conversation unread that’s marked so elsewhere (from %s), until somebody %s', async from => {
  layOut()
  firstUnreadId = null
  await open()
  expect(markRead).toHaveBeenCalled()
  firstUnreadId = from
  await mark()
  expect(firstUnread()).toBe(from ?? undefined)
  await act(async () => document.dispatchEvent(new Event('visibilitychange'))) // as after taking the phone out again
  expect(markRead).not.toHaveBeenCalled()
  await touch()
  await load(lines(0, 502))
  if (from === null) expect(markRead).toHaveBeenCalledWith('!r')
  else expect(markRead.mock.calls.map(([, upTo]) => upTo?.eventId)).toEqual(['$207'])
})

it('looks again for where to begin when the mark comes while it’s still looking', async () => {
  const slow = Promise.withResolvers<null>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValueOnce(slow.promise)
  await open()
  await mark()
  await act(async () => slow.resolve(null))
  expect(firstUnread()).toBe('$200')
})

it('goes on reading a thread when its room is marked', async () => {
  layOut()
  firstUnreadId = null
  vi.spyOn(chat, 'threads', 'get').mockReturnValue(standIn({threads: {here: '$t', unread: () => 0}}).threads)
  await open()
  await mark()
  expect(markRead).toHaveBeenCalled()
})

it('counts what’s on the screen at the mark, although all of it was read before', async () => {
  layOut()
  firstUnreadId = null
  await open()
  expect(markRead).toHaveBeenCalledWith('!r')
  firstUnreadId = '$200'
  await mark()
  expect(markRead).not.toHaveBeenCalled()
  await touch()
  expect(markRead.mock.calls.map(([, upTo]) => upTo?.eventId)).toEqual(['$207'])
})

describe('while a finger or the mouse is down', () => {
  const open500 = async () => {
    vi.useFakeTimers()
    firstUnreadId = null
    const sizes = layOut()
    await open()
    return sizes
  }
  const news: [string, () => Promise<void>][] = [
    ['a message', () => load(lines(0, 501))],
    ['news about the chat', () => {
      happenings = [{id: 'h', kind: 'named', at: 499, after: '499', by: {id: '@a', name: 'Ada'}} as unknown as Happening]
      return load(messages)
    }],
  ]
  it.each(news)('nothing moves when %s comes, so that the tap isn’t lost, and then it shows', async (_, come) => {
    await open500()
    const end = () => [...page.querySelectorAll('.timeline li')].slice(-2).map(({textContent}) => textContent)
    const before = end()
    await touch()
    await come()
    expect(end()).toEqual(before)
    await tell('pointerup')
    await tell('click')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(end()).not.toEqual(before)
  })

  it('what comes counts as read only once it shows, at the end', async () => {
    const {rows, topOf, view, height} = await open500()
    markRead.mockClear()
    await touch()
    await load(lines(0, 501))
    await tell('scroll')
    await act(() => vi.advanceTimersByTimeAsync(700))
    expect(markRead).not.toHaveBeenCalled()
    await tell('pointercancel')
    expect(topOf(rows().at(-1)!)).toBe(view - height)
    expect(rows().at(-1)!.getAttribute('data-event')).toBe('$500')
    expect(markRead).toHaveBeenCalled()
  })
})

it('leads from the start of a conversation to the room that it took the place of', async () => {
  messages = lines(0, 3)
  await open()
  const start = () => page.querySelector('.edge')!
  expect([start().textContent, start().querySelector('a')]).toEqual(['Start of the conversation', null])
  roomBefore = '!old'
  await load(lines(0, 3))
  expect([start().textContent, start().querySelector('a')?.getAttribute('href')]).toEqual(['Older messages are in the room before this one', roomHref('!old')])
})

it('says that the beginning of a thread can’t be seen, where the server doesn’t show it', async () => {
  messages = lines(0, 2)
  await open()
  expect(page.textContent).toContain('Start of the conversation')
  isCutOff = true
  await load(lines(0, 3))
  expect(page.textContent).toContain('You can’t see how this thread began')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Happening, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {happeningWordsFacet} from './extensionPoints'
import {PATIENCE_MS} from './opening'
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
let markedUnread = false
let firstUnreadId: string | null
const markRead = vi.fn<ChatApi['reading']['markRead']>(async () => {})
let place = Promise.withResolvers<string>()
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
  version: () => version, identities: {others: () => null},
  messages: () => messages,
  happenings: () => happenings,
  room: () => ({unread: 0, markedUnread}),
  replaced: {before: () => null},
  history: {hasOlder: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, hasNewer: () => false, loadBackTo: () => place.promise},
  reading: {position: async () => `${Math.random()}`, firstUnread: async () => firstUnreadId, missed: () => missed && missed.promise, markRead},
  threads: {here: null},
  around: {here: null},
  drafts: createDevice().reopen(),
} as unknown as ChatApi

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
  markedUnread = false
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

/** Gives everything a size, which nothing has without a browser. */
const layOut = () => {
  const [height, view] = [50, 500]
  const rows = () => [...page.querySelectorAll('.message')]
  const topOf = (row: Element) => rows().indexOf(row) * height - page.querySelector('.timeline')!.scrollTop
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => rows().length * height)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(view)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.unread-line')) return new DOMRect(0, topOf(this.nextElementSibling!), 300, 0)
    return this.matches('.message') ? new DOMRect(0, topOf(this), 300, height) : new DOMRect(0, 0, 300, view)
  })
  return {height, view, rows, topOf}
}

it.each([false, true])('goes back to a place that’s found late, unless something was sent meanwhile: %s', async isSent => {
  vi.useFakeTimers()
  place = Promise.withResolvers()
  const {height, view, rows, topOf} = layOut()
  await open()
  const scroller = page.querySelector('.timeline')!
  await act(async () => {
    scroller.scrollTop = 1000
    scroller.dispatchEvent(new Event('scroll', {bubbles: true}))
  })
  const read = rows().find(row => topOf(row) >= 0)!.getAttribute('data-event')!
  const whereItIs = () => topOf(page.querySelector(`[data-event="${read}"]`)!)
  const before = whereItIs()

  await load(lines(900, 960))
  expect(page.querySelector('[data-opening]')).not.toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
  expect(page.querySelector('[data-opening]')).toBeNull()
  // A recording goes out when a finger is lifted that was put down long before.
  const sent = isSent ? [{...line(960), mine: true, status: 'sending'} as Message] : []
  await load([...lines(900, 960), ...sent])
  await load([...lines(0, 960), ...sent])
  await act(async () => place.resolve(read.slice(1)))
  if (isSent) expect(topOf(rows().at(-1)!)).toBe(view - height)
  else expect(whereItIs()).toBe(before)
})

const touch = () => tell('pointerdown')
/** Together with a message, as when a phone that was away hears of both. */
const mark = () => {
  markRead.mockClear()
  markedUnread = true
  return load(lines(0, 501))
}

it.each([null, '$200'])('leaves an open conversation unread that’s marked so elsewhere, until somebody does something in it (from %s)', async from => {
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
  expect(markRead).toHaveBeenCalled()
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
  firstUnreadId = null
  vi.spyOn(chat, 'threads', 'get').mockReturnValue({here: '$t', unread: () => 0} as unknown as ChatApi['threads'])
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

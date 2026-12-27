import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from './context'
import {PATIENCE_MS} from './opening'
import {Timeline} from './Timeline'

const line = (i: number) => ({
  id: `${i}`, eventId: `$${i}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: i, mine: false, kind: 'm.text', body: `line ${i}`,
  caption: null, content: {}, status: 'sent', reactions: [], seenBy: [],
}) as unknown as Message
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(from + i))
let messages: Message[]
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
  room: () => ({unread: 0, markedUnread}),
  history: {hasOlder: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadBackTo: () => place.promise},
  reading: {firstUnread: async () => firstUnreadId, missed: () => missed && missed.promise, markRead},
  threads: {here: null},
  drafts: createDevice().reopen(),
} as unknown as ChatApi

const open = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Timeline roomId="!r" covered={false} /></AppProvider>))
const firstUnread = () => page.querySelector('.unread-line')?.nextElementSibling?.getAttribute('data-event')

const runtime = resolveFacetRuntimeSync([])
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  messages = lines(0, 500)
  missed = null
  markedUnread = false
  firstUnreadId = '$200'
  markRead.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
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

const touch = () => act(async () => page.querySelector('.timeline')!.dispatchEvent(new Event('pointerdown', {bubbles: true})))
const readUpTo = () => markRead.mock.calls.map(([, upTo]) => upTo?.eventId)
/** As after reading it on any device. */
const unmark = () => {
  markRead.mockClear()
  markedUnread = false
  return load(lines(0, 501))
}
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
  vi.spyOn(chat, 'threads', 'get').mockReturnValue({here: '$t'} as ChatApi['threads'])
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
  expect(readUpTo()).toEqual(['$207'])
})

it('counts it once more when it’s marked from the same message again', async () => {
  layOut()
  firstUnreadId = null
  await open()
  firstUnreadId = '$200'
  await mark()
  await touch()
  await unmark()
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(readUpTo()).toEqual([])
  await mark()
  expect(readUpTo()).toEqual([])
  await touch()
  expect(readUpTo()).toEqual(['$207'])
})

it.each([true, false])('counts nothing from where it began before, while it looks for where a new mark begins, or if that fails (found: %s)', async isFound => {
  layOut()
  await open() // with the line at $200
  await touch()
  const slow = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockReturnValueOnce(slow.promise)
  await mark()
  await touch()
  await act(async () => {
    page.querySelector('.timeline')!.scrollTop += 500
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(readUpTo()).toEqual([])
  await act(async () => (isFound ? slow.resolve('$100') : slow.reject(new Error('offline'))))
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(readUpTo()).toEqual(isFound ? ['$217'] : [])
})

import {act, useEffect} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from '@/features/replies'
import {AppProvider, useJump} from './context'
import {SECOND_TAP_MS} from './settled'
import {Timeline} from './Timeline'

const line = (i: number, original?: number) => ({
  id: `${i}`, eventId: `$${i}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: i, mine: false, kind: 'm.text', body: `line ${i}`,
  caption: null, content: {}, status: 'sent', reactions: [], seenBy: [], threadId: null, trustIssue: null,
  replyTo: original === undefined ? null : {id: `$${original}`, state: 'known', senderName: 'Ada', text: `line ${original}`, trustIssue: null},
}) as unknown as Message
/** 490 answers 460, and so on. */
const ANSWERS: Record<number, number> = {490: 460, 460: 445, 497: 493}
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(from + i, ANSWERS[from + i]))

let messages: Message[]
let version = 0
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
  version: () => version,
  messages: () => messages,
  room: () => null,
  history: {hasOlder: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadBackTo: async (_: string, eventId: string) => {
    const found = messages.find(message => message.eventId === eventId)
    if (!found) throw new Error('That message isn’t there any more.')
    return found.id
  }},
  reading: {firstUnread: async () => null, missed: () => null, markRead: async () => {}},
  replies: {canReply: () => false, load: async () => {}},
  threads: {here: null, of: async () => null},
  drafts: createDevice().reopen(),
} as unknown as ChatApi

const [HEIGHT, VIEW] = [50, 500]
let page: HTMLElement
let root: Root
const timeline = () => page.querySelector('.timeline')!
const rows = () => [...page.querySelectorAll('.message')]
const whereIs = (row: Element) => rows().indexOf(row) * HEIGHT - timeline().scrollTop
const topOf = (i: number) => whereIs(page.querySelector(`[data-event="$${i}"]`)!)
const isOnScreen = (i: number) => topOf(i) >= 0 && topOf(i) <= VIEW - HEIGHT

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  // Nothing is laid out here, so every message gets the same height.
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => rows().length * HEIGHT)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('.message') ? new DOMRect(0, whereIs(this), 300, HEIGHT) : new DOMRect(0, 0, 300, VIEW)
  })
  Element.prototype.animate = vi.fn()
  location.hash = '#/room/!r'
  messages = lines(0, 500)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const JumpAtOnce = () => {
  const jump = useJump()
  useEffect(() => void jump('!r', '$460', {replace: true}), [jump])
  return null
}
const runtime = resolveFacetRuntimeSync(repliesFeature)
const open = async (atMessage = false) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{atMessage && <JumpAtOnce />}<Timeline roomId="!r" covered={false} /></AppProvider>))
  await tellOfScroll()
}
/** The browser does, whatever moved the view. */
const tellOfScroll = () => act(async () => void timeline().dispatchEvent(new Event('scroll', {bubbles: true})))
const scrollBy = async (by: number) => {
  timeline().scrollTop += by
  await tellOfScroll()
}
const [BACK, NEWEST] = ['Back to where you were', 'Go to the newest message']
const button = (name: string) => page.querySelector<HTMLElement>(`button[aria-label="${name}"]:not([hidden])`)
const press = async (element: HTMLElement) => {
  await act(async () => element.click())
  await tellOfScroll()
}
const follow = (i: number) => press(page.querySelector<HTMLElement>(`[data-event="$${i}"] .quote`)!)
const pause = () => act(() => new Promise(resolve => setTimeout(resolve, SECOND_TAP_MS + 20)))

it('after following a quote, the button leads back to the same place, and then to the newest message', async () => {
  await open()
  await scrollBy(-200)
  expect(button(BACK)).toBeNull()
  const before = topOf(490)
  await follow(490)
  expect(isOnScreen(460)).toBe(true)
  expect(button(NEWEST)).toBeNull()
  await press(button(BACK)!)
  expect(topOf(490)).toBe(before)
  expect(button(BACK)).toBeNull()
  await pause()
  await press(button(NEWEST)!)
  expect(isOnScreen(499)).toBe(true)
  expect(button(NEWEST)).toBeNull()
})

it('leads back step by step after several', async () => {
  await open()
  await follow(490)
  const between = topOf(460)
  await follow(460)
  expect(isOnScreen(445)).toBe(true)
  await press(button(BACK)!)
  expect(topOf(460)).toBe(between)
  await press(button(BACK)!)
  expect(isOnScreen(499)).toBe(true)
  expect(button(BACK) ?? button(NEWEST)).toBeNull()
})

it('shows what came meanwhile below the place it leads back to', async () => {
  await open()
  const before = topOf(490)
  await follow(490)
  await load(lines(0, 520))
  await press(button(BACK)!)
  expect(topOf(490)).toBe(before)
  expect(button(NEWEST)).not.toBeNull()
})

it('leads only to the newest message once somebody has scrolled back by hand', async () => {
  await open()
  await scrollBy(-300)
  const before = topOf(490)
  await follow(490)
  await scrollBy(topOf(490) - before - 10)
  expect(button(BACK)).not.toBeNull()
  await scrollBy(20)
  expect(button(BACK)).toBeNull()
  await scrollBy(-1000)
  expect(button(BACK)).toBeNull()
  expect(button(NEWEST)).not.toBeNull()
})

it('also once somebody has sent something', async () => {
  await open()
  await follow(490)
  await load([...messages, {...line(500), mine: true, status: 'sending'}])
  await tellOfScroll()
  expect(isOnScreen(500)).toBe(true)
  await scrollBy(-1000)
  expect(button(BACK)).toBeNull()
  expect(button(NEWEST)).not.toBeNull()
})

it('the second half of a double tap doesn’t lead on to the newest message', async () => {
  await open()
  await scrollBy(-200)
  const before = topOf(490)
  await follow(490)
  await press(button(BACK)!)
  await press(button(NEWEST)!)
  expect(topOf(490)).toBe(before)
})

it('marking the conversation as read goes to the newest message all the same', async () => {
  await open()
  await follow(490)
  await press(page.querySelector<HTMLElement>('.to-newest')!) // as `mark-read` does
  expect(isOnScreen(499)).toBe(true)
  expect(button(BACK)).toBeNull()
})

it('forgets the place when the list starts over without it', async () => {
  await open()
  await follow(490)
  await load(lines(900, 960))
  await tellOfScroll()
  await scrollBy(-1000)
  expect(button(BACK)).toBeNull()
  expect(button(NEWEST)).not.toBeNull()
})

it('forgets the place when everything there was deleted', async () => {
  await open()
  await follow(490)
  await load([...lines(0, 485), ...lines(500, 560)])
  await tellOfScroll()
  expect(isOnScreen(460)).toBe(true)
  expect(button(BACK)).toBeNull()
  expect(button(NEWEST)).not.toBeNull()
})

it('there’s no way back from a quote so near that the view is still at the end', async () => {
  await open()
  await follow(497)
  expect(topOf(499)).toBeGreaterThan(VIEW - HEIGHT)
  await scrollBy(-1000)
  expect(button(BACK)).toBeNull()
})

it('there’s no way back from a message that the conversation was opened at', async () => {
  location.hash = '#/room/!r/message/$460'
  await open(true)
  await tellOfScroll()
  expect(isOnScreen(460)).toBe(true)
  expect(button(BACK)).toBeNull()
  expect(button(NEWEST)).not.toBeNull()
})

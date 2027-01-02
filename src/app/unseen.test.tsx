import {act, useEffect, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {timelineButtonsFeature} from '@/features/timelineButtons'
import {THERE_MS} from './attendance'
import {AppProvider, RoomProvider, useJump} from './context'
import {change, timelineButtonsFacet, type TimelineButton} from './extensionPoints'
import {ASK_AGAIN_MS, LANDING_MS, PATIENCE_MS} from './opening'
import {SECOND_TAP_MS} from './settled'
import {focusRow} from './shortcuts/focus'
import {Timeline} from './Timeline'
import {GIVE_UP_MS} from './useSeen'

const NOT_FOUND = 'Couldn’t find that message.'
const line = (i: number, over: Partial<Message> = {}) => ({
  id: `${i}`, eventId: `$${i}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: i, mine: false, kind: 'm.text', body: `line ${i}`, highlighted: false,
  caption: null, content: {}, linked: [], status: 'sent', reactions: [], seenBy: [], threadId: null, trustIssue: null, replyTo: null, ...over,
}) as unknown as Message
const lines = (to: number, mentions: number[] = []) => Array.from({length: to}, (_, i) => line(i, {highlighted: mentions.includes(i)}))

let messages: Message[]
let version = 0
/** How far the account has read, for the server: the first unread message. */
let unreadFrom: string | null | Promise<string>
/** One that's longer than the others, usually than the screen. */
let tall: number | null
let tallBy: number
/** Nobody can say how far the account has read, though there may be a connection (`isLive`). */
let isOffline: boolean
let isLive: boolean
/** Messages were left out, and nobody has asked yet whether any were. */
let isBehind: boolean
/** What the engine says about how far was read. Something else each time if it's null. */
let position: string | null
let positions = 0
let markedUnread: boolean
/** Achat still finds out whether something was missed. */
let missing: Promise<boolean> | null
/** When the last message was sent that was read, where `unreadFrom` says nothing. */
let readTo: number
const readAll = () => { [unreadFrom, readTo] = [null, messages.findLast(({eventId}) => eventId !== null)?.sentAt ?? -1] }
/** How much is new there by the engine's count. */
let unread: number
/** Why telling the server fails. */
let broken: Error | null
/** Up to where the server was told, or `true` for everything. */
let told: (string | true)[]
const listeners = new Set<() => void>()
const load = (now: Message[]) => act(async () => {
  messages = now
  version++
  listeners.forEach(listener => listener())
})
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  live: () => isLive,
  messages: () => messages,
  room: () => ({unreadInRoom: unread, markedUnread}),
  history: {hasOlder: () => false, isBehind: () => isBehind, isCutOff: () => false, isHeldUp: () => false, hasNewer: () => false, loadBackTo: async (_: string, eventId: string) => eventId.slice(1), find: async (_: string, eventId: string) => ({id: eventId.slice(1), around: null})},
  reading: {firstUnread: async () => {
    if (isOffline) throw new Error('offline')
    // What came since it opened, or since everything was read, is unread.
    return await unreadFrom ?? messages.find(({sentAt, eventId, mine}) => sentAt > readTo && eventId !== null && !mine)?.eventId ?? null
  }, position: async () => position ?? `${positions++}`, missed: () => (isBehind ? Promise.resolve().then(() => !(isBehind = false)) : missing), markRead: async (_: string, upTo?: Message) => {
    if (broken) throw broken
    told.push(upTo ? upTo.eventId! : true)
    if (!upTo) readAll()
  }},
  threads: {here: null, of: async () => null},
  happenings: () => [], identities: {others: () => null}, replaced: {before: () => null},
})

const [HEIGHT, VIEW] = [50, 500]
let view: number
let page: HTMLElement
let root: Root
let visible: DocumentVisibilityState
const timeline = () => page.querySelector('.timeline')!
const rows = () => [...page.querySelectorAll('.message')]
const heightOf = (row: Element) => (row.getAttribute('data-event') === `$${tall}` ? tallBy : HEIGHT)
const heightOfAll = (all: Element[]) => all.reduce((sum, row) => sum + heightOf(row), 0)
const whereIs = (row: Element) => heightOfAll(rows().slice(0, rows().indexOf(row))) - timeline().scrollTop
const isOnScreen = (i: number) => {
  const top = whereIs(page.querySelector(`[data-event="$${i}"]`)!)
  return top >= 0 && top <= VIEW - HEIGHT
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame']})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => heightOfAll(rows()))
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => view)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('.message') ? new DOMRect(0, whereIs(this), 300, heightOf(this)) : this.matches('.unread-line') ? new DOMRect(0, whereIs(this.nextElementSibling!), 300, 0) : new DOMRect(0, 0, 300, view)
  })
  visible = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
  Element.prototype.animate = vi.fn()
  location.hash = '#/room/!r'
  ;[unreadFrom, told, tall, unread, broken, jumpsTo, isOffline, isLive, isBehind, missing, tallBy, markedUnread, readTo, view, position] = [null, [], null, 0, null, null, false, true, false, null, 2 * VIEW, false, -1, VIEW, null]
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => void dispatchEvent(new Event('pointercancel')))
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Somebody follows a link to this message there. */
let jumpsTo: number | null
const JumpAtOnce = ({to}: {to: number}) => {
  const jump = useJump()
  useEffect(() => void jump('!r', `$${to}`, {replace: true}), [jump, to])
  return null
}
const open = async (now: Message[], ...more: ReturnType<typeof change>[]) => {
  messages = now
  if (unreadFrom === null) readAll()
  const runtime = resolveFacetRuntimeSync([timelineButtonsFeature, more])
  const draw = (inside: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><RoomProvider value="!r">{inside}</RoomProvider></AppProvider>))
  if (jumpsTo !== null) await draw(<JumpAtOnce key="jump" to={jumpsTo} />) // it's known before the conversation shows
  cover = async covered => {
    await draw(<Timeline key="timeline" roomId="!r" covered={covered} />)
    await pause()
  }
  await cover(false)
}
/** Opens a page over the conversation, or closes it. */
let cover: (covered: boolean) => Promise<void>
const tellOfScroll = () => act(async () => void timeline().dispatchEvent(new Event('scroll', {bubbles: true})))
/** Long enough for what was read to be told, and for a tap to count again. */
const pause = async () => {
  await tellOfScroll()
  await act(() => vi.advanceTimersByTimeAsync(600))
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const scrollBy = async (by: number) => {
  timeline().scrollTop += by
  await pause()
}
const buttons = () => [...page.querySelectorAll<HTMLElement>('.timeline-buttons > button')]
const shown = () => buttons().map(({textContent}) => textContent)
let clock = 10_000
const press = async (text: string, after = SECOND_TAP_MS) => {
  clock += after
  const click = new MouseEvent('click', {bubbles: true})
  Object.defineProperty(click, 'timeStamp', {value: clock})
  await act(async () => void buttons().find(({textContent}) => textContent!.startsWith(text))!.dispatchEvent(click))
  await pause()
}

const button = (over: Partial<TimelineButton>) => timelineButtonsFacet.of({id: 'x', show: () => ({text: 'x', label: 'x'}), run: () => {}, ...over})

it('↓ says how many messages of others are below what somebody has got to', async () => {
  await open(lines(100))
  expect(shown()).toEqual([])
  await scrollBy(-2000)
  expect(shown()).toEqual(['↓'])
  await load([...lines(103), line(103, {mine: true})])
  expect(shown()).toEqual(['↓3'])
  expect(buttons()[0].getAttribute('aria-label')).toBe('Go to the newest message, 3 new')
  await press('↓')
  expect(shown()).toEqual([])
})

it('counts nothing as seen that shows only because the list has started over, until the view is back where it was', async () => {
  await open(lines(30))
  await scrollBy(-timeline().scrollTop)
  await load(lines(55, [45]).slice(40))
  await load(lines(55, [45]))
  await pause()
  expect(isOnScreen(0)).toBe(true)
  expect(shown()).toEqual(['@', '↓25'])
})

it('takes nothing for read while it says that it couldn’t find a message, and after that only what’s on the screen', async () => {
  vi.spyOn(chat.history, 'find').mockRejectedValue(new Error('That message isn’t there any more.'))
  ;[unreadFrom, unread, jumpsTo] = ['$20', 80, 500]
  await open(lines(100))
  const says = () => page.querySelector('.toast')?.textContent ?? null
  expect([says(), isOnScreen(20), isOnScreen(99)], 'it shows the first unread message meanwhile').toEqual([NOT_FOUND, true, false])
  let meanwhile = told.length
  while (says()) {
    meanwhile = told.length
    await wait(100)
  }
  expect(meanwhile, 'told while it said so').toBe(0)
  await pause()
  expect(told).toEqual(['$27'])
})

it('@ leads to each mention that hasn’t been on the screen, one after the other', async () => {
  unreadFrom = '$20'
  await open(lines(100, [5, 22, 60, 80]))
  expect(shown(), 'the one on the screen is seen, and the one from before was read').toEqual(['@2', expect.stringMatching(/^↓/)])
  await press('@')
  expect([isOnScreen(60), shown()[0]]).toEqual([true, '@'])
  await press('@')
  expect([isOnScreen(80), shown()[0]]).toEqual([true, expect.stringMatching(/^↓/)])
})

it('still has a mention that ↓ jumped past, and tells the server only up to there until it’s seen', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  expect(isOnScreen(99)).toBe(true)
  expect(shown()).toEqual(['@'])
  expect(told.at(-1)).toBe('$59')
  await load(lines(101, [60]))
  await pause()
  expect(told, 'also when something new comes').not.toContain(true)
  await press('@')
  expect([isOnScreen(60), shown()]).toEqual([true, ['↓']])
  await press('↓')
  expect(told.at(-1)).toBe(true)
})

it.each(['the page was hidden', 'the connection was gone'])('leads nobody from the end back up to a mention they jumped past, when one message came while %s', async what => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  expect(told.at(-1)).toBe('$59')
  unreadFrom = '$60'
  const change = async (away: boolean) => {
    if (what === 'the page was hidden') visible = away ? 'hidden' : 'visible'
    else isLive = !away
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await load(messages)
  }
  await change(true)
  await load(lines(101, [60]))
  await change(false)
  await wait(2000)
  expect(isOnScreen(100)).toBe(true)
  expect(shown(), 'and still says so').toEqual(['@'])
  await change(true)
  await load(lines(140, [60]))
  await change(false)
  await wait(2000)
  expect(whereIs(page.querySelector('[data-event="$101"]')!), 'the first one that was missed').toBe(60)
})

it('says at once how much was missed to somebody who had scrolled up, and counts none of it as read', async () => {
  await open(lines(100))
  await scrollBy(-2000)
  const before = told.length
  visible = 'hidden'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await load(lines(140, [120]))
  visible = 'visible'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await wait(2000)
  expect(shown()).toEqual(['@', '↓40'])
  expect(told).toHaveLength(before)
})

it('goes to the first one that was missed, also when somebody left again before that was found', async () => {
  await open(lines(100, [60]))
  const look = async (now: DocumentVisibilityState, many: number) => {
    visible = now
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await load(lines(many, [60]))
  }
  const found = Promise.withResolvers<string>()
  unreadFrom = found.promise
  await look('hidden', 101)
  await look('visible', 101)
  await wait(2000)
  await look('hidden', 140)
  await look('visible', 140)
  await wait(2000)
  await act(async () => found.resolve('$60'))
  await wait(2000)
  expect(whereIs(page.querySelector('[data-event="$100"]')!)).toBe(60)
})

it('stays with what somebody writes without a connection', async () => {
  await open(lines(100))
  isLive = false
  await load(messages)
  const mine = (many: number, status: string) => [...lines(100), ...Array.from({length: many}, (_, i) => line(100 + i, {mine: true, eventId: null, status} as Partial<Message>))]
  const below = () => rows().length * HEIGHT - VIEW - timeline().scrollTop
  for (let many = 1; many <= 12; many++) {
    for (const status of ['sending', 'waiting']) {
      await load(mine(many, status))
      expect(below(), `after the ${many}. one`).toBe(0)
    }
  }
  isLive = true
  await load(lines(112).map((one, i) => (i < 100 ? one : {...one, mine: true})))
  await wait(2000)
  expect(below()).toBe(0)
  await load([...messages, line(112)])
  expect(below(), 'and follows again').toBe(0)
})

it.each([true, false])('scrolling past it by hand is seeing it, also without a connection (connected: %s)', async connected => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  isLive = connected
  await load(messages)
  const before = told.length
  for (let left = 1; left > 0;) {
    left = 100 * HEIGHT - VIEW - timeline().scrollTop
    await scrollBy(Math.min(400, left))
  }
  expect(isOnScreen(99)).toBe(true)
  expect(shown()).toEqual([])
  if (!connected) expect(told).toHaveLength(before)
  isLive = true
  await load(messages)
  await pause()
  expect(shown()).toEqual([])
  expect(told.at(-1)).toBe(true)
})

it.each(['only looks on', 'has written there before'])('goes to the first one that was left out when more came at once than one answer brings, and counts nothing below as read, for who %s', async who => {
  await open(lines(100))
  if (who !== 'only looks on') await act(async () => void dispatchEvent(new Event('input')))
  told = []
  const late = Promise.withResolvers<string>()
  ;[isBehind, unreadFrom] = [true, late.promise]
  await load(lines(140).slice(120))
  await pause()
  expect(told).toEqual([])
  messages = lines(140) // what the search loads
  await act(async () => late.resolve('$100'))
  await load(messages)
  await pause()
  expect(whereIs(page.querySelector('[data-event="$100"]')!)).toBe(60)
  expect([shown(), told]).toEqual([['↓31'], ['$107']])
})

it.each(['sending', 'waiting'])('leaves somebody with what they have just written if others wrote more meanwhile than one answer brings (%s)', async status => {
  await open(lines(100))
  await act(async () => void dispatchEvent(new Event('input')))
  const mine = line(140, {mine: true, eventId: null, status} as Partial<Message>)
  await load([...messages, mine])
  await pause()
  ;[isBehind, unreadFrom] = [true, Promise.resolve('$100')]
  await load([...lines(140).slice(120), mine])
  await load([...lines(140), mine])
  await wait(2000)
  expect(isOnScreen(140)).toBe(true)
})

it('stays with who reads at the line, though more comes at once than one answer brings', async () => {
  unreadFrom = '$50'
  await open(lines(100))
  const at = () => whereIs(page.querySelector('[data-event="$50"]')!)
  expect([at(), told.at(-1)]).toEqual([60, '$57'])
  const late = Promise.withResolvers<string>()
  ;[isBehind, unreadFrom] = [true, late.promise]
  await load(lines(140).slice(120))
  await load(lines(140))
  await wait(2000)
  await act(async () => late.resolve('$58'))
  await wait(2000)
  expect(isOnScreen(50)).toBe(true)
  expect(Math.abs(at() - 60)).toBeLessThan(HEIGHT)
})

it('has nothing count as read that came while a page lay over the conversation, but what’s on the screen after that', async () => {
  await open(lines(100))
  told = []
  await cover(true)
  await load(lines(140))
  await wait(2000)
  await cover(false)
  expect([told, shown()]).toEqual([[], ['↓30']])
  await press('↓')
  expect([told.at(-1), shown()]).toEqual([true, []])
})

it('doesn’t count the last one as read that’s just below the screen, though that’s nearly the end', async () => {
  await open(lines(100))
  told = []
  visible = 'hidden'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await load(lines(110))
  visible = 'visible'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await wait(2000)
  await pause()
  expect(whereIs(page.querySelector('[data-event="$100"]')!)).toBe(60)
  expect(told.at(-1)).toBe('$107')
})

it('doesn’t take what comes between two messages on the screen for passed', async () => {
  const all = lines(60)
  await open(all.slice(0, 10))
  told = []
  isLive = false
  await load([...all.slice(0, 10), all[40]])
  ;[isLive, unreadFrom] = [true, '$10']
  await load(all)
  await wait(2000)
  await pause()
  expect(told.filter(upTo => upTo === true || Number(upTo.slice(1)) > 18)).toEqual([])
})

it('finds a mention that went by while nobody was looking', async () => {
  await open(lines(20))
  const before = told.length
  visible = 'hidden'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await load(lines(21, [20]))
  await pause()
  await load(lines(60, [20, 30]))
  await pause()
  visible = 'visible'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await pause()
  expect(isOnScreen(20), 'the first one that was missed').toBe(true)
  expect(shown()).toEqual(['@', '↓31'])
  expect(told.slice(before), 'and nothing more than what’s on the screen counts as read').toEqual(['$27'])
})

it.each(['with “Mark as read”, on another device or by writing something'])('ends when somebody has read it all %s', async () => {
  ;[unreadFrom, unread] = ['$20', 3]
  await open(lines(100, [60]))
  await press('↓')
  expect(shown()).toEqual(['@'])
  unread = 0
  readAll()
  await load(lines(100, [60]))
  expect(shown()).toEqual([])
  await load(lines(103, [60]))
  await pause()
  expect(told.at(-1), 'and reading goes on').toBe(true)
})

it('ends for the mentions that were read on another device, also if others are still unread', async () => {
  ;[unreadFrom, unread] = ['$20', 80]
  await open(lines(100, [60, 70]))
  await press('↓')
  expect(shown()).toEqual(['@2'])
  ;[unread, unreadFrom] = [35, '$65']
  await load(messages)
  expect(shown()).toEqual(['@'])
})

it('has nothing left of what came while nobody was looking and was read on another device', async () => {
  await open(lines(20))
  visible = 'hidden'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  unread = 40
  await load(lines(60, [20, 30]))
  await pause()
  unread = 0
  readAll()
  await load(messages)
  visible = 'visible'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await pause()
  expect(shown()).toEqual([])
})

it('goes on telling what was read after somebody has read a mention below on another device', async () => {
  await open(lines(100))
  await scrollBy(-2000)
  unread = 30
  await load(lines(130, [110]))
  unread = 0
  readAll()
  await load(messages)
  expect(shown()).toEqual(['↓'])
  await press('↓')
  await load(lines(133, [110]))
  await pause()
  expect(told.at(-1)).toBe(true)
})

it('has what was missed count as read only with ↓, and then only up to a mention that’s among it', async () => {
  await open(lines(20))
  const before = told.length
  const late = Promise.withResolvers<string>()
  unreadFrom = late.promise
  await load(lines(220, [50]).slice(200))
  await pause()
  expect(told).toHaveLength(before)
  messages = lines(220, [50]) // what the search loads
  await act(async () => late.resolve('$20'))
  await load(messages)
  await pause()
  expect(shown()).toEqual(['@', '↓99+'])
  expect(told, 'nobody has seen the others').toHaveLength(before)
  await press('↓')
  expect([shown(), told.at(-1)]).toEqual([['@'], '$49'])
})

it('goes by what’s here when nobody can say what was missed', async () => {
  await open(lines(20))
  isOffline = true
  await load(lines(220, [50, 205]).slice(200))
  await pause()
  expect(told).not.toContain('$204')
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  await press('↓')
  expect(told.at(-1), 'only a mention that’s here holds it').toBe('$204')
})

it('goes by where the conversation opened while nobody can say more', async () => {
  vi.spyOn(chat.reading, 'firstUnread').mockResolvedValueOnce('$20').mockRejectedValue(new Error('refused'))
  await open(lines(100, [60]))
  await press('↓')
  expect(shown()).toEqual(['@'])
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  expect([shown(), told.at(-1)]).toEqual([['@'], '$59'])
})

it.each([[[], true], [[60], '$59']])('goes by it also before there’s an answer, because somebody may leave (mentions: %j)', async (mentions, upTo) => {
  vi.spyOn(chat.reading, 'firstUnread').mockResolvedValueOnce('$20').mockReturnValue(Promise.withResolvers<string | null>().promise)
  await open(lines(100, mentions))
  expect(told.at(-1)).not.toBe(upTo)
  await press('↓')
  expect(told.at(-1)).toBe(upTo)
})

/** The conversation opens at `$40`, and then come messages from above that, with a mention. */
const openWithMissed = async (then: () => void) => {
  const missed = Promise.withResolvers<boolean>()
  vi.spyOn(chat.reading, 'missed').mockReturnValueOnce(missed.promise)
  const all = lines(100, [30])
  await open([...all.slice(0, 11), ...all.slice(40)])
  await load(all)
  then()
  await act(async () => missed.resolve(true))
  await act(async () => void dispatchEvent(new Event('pointerdown'))) // or the view would go to where it's found
  await press('↓')
}
it.each(['takes its time', 'is refused'])('doesn’t go by it once there’s more above, also when the search for that %s', async how => {
  const late = Promise.withResolvers<string>()
  const search = vi.spyOn(chat.reading, 'firstUnread').mockResolvedValue('$40')
  await openWithMissed(() => {
    search.mockReturnValue(late.promise)
    if (how === 'is refused') search.mockRejectedValueOnce(new Error('refused'))
  })
  expect(told).toEqual([])
  await act(async () => late.resolve('$11'))
  await pause()
  expect(shown()[0]).toBe('@')
  expect(told.filter(upTo => upTo === true || Number(upTo.slice(1)) >= 30)).toEqual([])
})
it('doesn’t go by it then either while nobody can say more', async () => {
  const search = vi.spyOn(chat.reading, 'firstUnread').mockResolvedValue('$40')
  await openWithMissed(() => search.mockRejectedValue(new Error('refused')))
  expect(told).toEqual([])
})

it('asks again before it gives up on what a list that started over lacks', async () => {
  await open(lines(20))
  isOffline = true
  await load(lines(220, [50]).slice(200))
  await pause()
  const before = told.length
  await wait(ASK_AGAIN_MS)
  expect(told).toHaveLength(before)
  isOffline = false
  messages = lines(220, [50])
  await wait(ASK_AGAIN_MS)
  await load(messages)
  await pause()
  await press('↓')
  expect([shown(), told.at(-1)]).toEqual([['@'], '$49'])
})

it('asks for the whole time again once another device has marked it as unread', async () => {
  await open(lines(100))
  isOffline = true
  await load(lines(101))
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  told = []
  markedUnread = true
  await load(messages)
  await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
  await pause()
  expect(told).toEqual([])
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  expect(told).toContain(true)
})

it('doesn’t give up as long as there’s no connection, also if more comes meanwhile', async () => {
  await open(lines(20))
  const before = told.length
  ;[isOffline, isLive] = [true, false]
  await load(lines(220).slice(200))
  await wait(3 * GIVE_UP_MS)
  isLive = true
  await load(lines(221).slice(200))
  await pause()
  expect(told).toHaveLength(before)
})

it('gives up in time also where something new comes all the while', async () => {
  await open(lines(20))
  isOffline = true
  for (let i = 0; i <= GIVE_UP_MS / 1000 + 1; i++) {
    await load(lines(220 + i).slice(200))
    await wait(1000)
  }
  expect(told.at(-1)).toBe(true)
})

it('notices in a while when a mention was read on another device and nothing else has changed', async () => {
  ;[unreadFrom, unread, position] = ['$20', 80, 'here']
  await open(lines(100, [60]))
  await press('↓')
  await wait(ASK_AGAIN_MS)
  expect(shown()).toEqual(['@'])
  ;[unreadFrom, position] = ['$61', 'further']
  await wait(ASK_AGAIN_MS)
  expect(shown()).toEqual([])
  await pause()
  expect(told.at(-1)).toBe(true)
})

it('looks for the first unread message again only once more was read', async () => {
  ;[unreadFrom, position] = ['$20', 'here']
  await open(lines(100, [60]))
  const search = vi.spyOn(chat.reading, 'firstUnread')
  await press('↓')
  for (let i = 1; i < 5; i++) await load(lines(100 + i, [60]))
  await wait(5 * ASK_AGAIN_MS)
  expect(search).not.toHaveBeenCalled()
  position = 'further'
  await load(lines(106, [60]))
  expect(search).toHaveBeenCalledOnce()
  await load(lines(107, [60]).slice(90))
  expect(search, 'or when the list doesn’t go back that far').toHaveBeenCalledTimes(2)
})

it('asks again once something is there, or what was read before that would be new', async () => {
  position = 'here'
  await open([])
  await load(lines(100, [3]).slice(90))
  readAll()
  await load(lines(100, [3]))
  await pause()
  expect(shown()).toEqual([])
  expect(told.at(-1)).toBe(true)
})

it('asks again later after it has given up', async () => {
  position = 'here'
  await open(lines(20))
  isOffline = true
  await load(lines(220, [50, 205]).slice(200))
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  expect(shown()[0]).toBe('@')
  isOffline = false
  await load(lines(221, [50, 205]))
  await pause()
  expect(shown()[0]).toBe('@2')
})

it('doesn’t go on asking when nothing is held back', async () => {
  await open(lines(100))
  await wait(ASK_AGAIN_MS)
  const before = positions
  await wait(10 * ASK_AGAIN_MS)
  expect(positions).toBe(before)
})

describe('what comes while achat finds out how far was read', () => {
  it('stays new, though the answer was that nothing is unread', async () => {
    position = 'here'
    await open(lines(100))
    await scrollBy(-2000)
    const late = Promise.withResolvers<null>()
    vi.spyOn(chat.reading, 'firstUnread').mockReturnValueOnce(late.promise)
    ;[position, unread] = ['further', 1]
    await load(messages)
    messages = lines(131, [100]) // and the page hasn't heard of it yet
    await act(async () => late.resolve(null))
    await load(messages)
    expect(shown()).toEqual(['@', '↓31'])
    told = []
    await press('↓')
    expect(shown()).toEqual(['@'])
    expect(told.filter(upTo => upTo !== '$99')).toEqual([])
  })

  it('stays new when the list has started over meanwhile, without all of it', async () => {
    position = 'here'
    await open(lines(100))
    const late = Promise.withResolvers<null>()
    vi.spyOn(chat.reading, 'firstUnread').mockReturnValueOnce(late.promise)
    ;[position, unread, told] = ['further', 1, []]
    await load(messages)
    messages = lines(231, [150]).slice(200)
    await act(async () => late.resolve(null))
    expect(told).toEqual([])
    messages = lines(231, [150]) // what the next search loads
    await load(messages)
    await pause()
    expect(shown()).toEqual(['@'])
    expect(told).not.toContain(true)
  })

  it('stays new when nobody can say it in the end', async () => {
    ;[isOffline, jumpsTo] = [true, 5]
    await open(lines(100))
    await wait(ASK_AGAIN_MS)
    await load(lines(131, [100]))
    await wait(GIVE_UP_MS + ASK_AGAIN_MS)
    expect(shown()[0]).toBe('@')
  })

  it('isn’t read before it’s drawn either when it comes into the middle', async () => {
    const all = lines(100, [50])
    await open(all.filter(({sentAt}) => sentAt !== 50))
    told = []
    messages = all
    await pause()
    expect(told).toEqual([])
  })

  it('is told once it’s drawn, though the last message and the count are the same', async () => {
    await open(lines(100))
    told = []
    messages = lines(100).map(message => (message.sentAt === 98 ? {...message, body: 'changed'} : message))
    await pause()
    expect(told).toEqual([])
    await load(messages)
    expect(told).toEqual([true])
  })

  it('has it asked again when the first unread message was deleted meanwhile', async () => {
    ;[unreadFrom, position] = ['$20', 'here']
    await open(lines(100, [60]))
    await press('↓')
    ;[unreadFrom, position] = ['$gone', 'further']
    await wait(ASK_AGAIN_MS)
    expect(shown()).toEqual(['@'])
    unreadFrom = '$61'
    await wait(ASK_AGAIN_MS)
    expect(shown()).toEqual([])
  })

  it('isn’t read at the end before it’s drawn', async () => {
    await open(lines(100))
    told = []
    messages = lines(131, [100])
    await pause()
    expect(told).not.toContain(true)
    await load(messages)
    await pause()
    expect(shown()).toEqual(['@'])
    expect(told).not.toContain(true)
  })
})

it('ignores an answer that’s older than the last question', async () => {
  const late = Promise.withResolvers<string>()
  vi.spyOn(chat.reading, 'firstUnread').mockResolvedValueOnce('$20').mockReturnValueOnce(late.promise).mockResolvedValue('$100')
  await open(lines(100, [60]))
  await load(lines(101, [60])) // meanwhile, all of the others were read elsewhere
  await press('↓')
  expect(shown()).toEqual([])
  await act(async () => late.resolve('$20'))
  await load(messages)
  expect(shown()).toEqual([])
})

it('counts again from the message that somebody marks as unread for the second time', async () => {
  await open(lines(100))
  for (let time = 0; time < 2; time++) {
    ;[unreadFrom, markedUnread] = ['$50', true]
    await load(messages)
    await pause()
    told = []
    await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
    await pause()
    expect(told, `the ${time + 1}. time`).toEqual(['$57'])
    markedUnread = false
    readAll()
    await load(messages)
    await pause()
  }
})

it('hears of reading on another device also when just as much has come since', async () => {
  await open(lines(100))
  await scrollBy(-2000)
  unread = 2
  await load(lines(102, [100]))
  expect(shown()).toEqual(['@', '↓2'])
  readAll()
  await load(lines(104, [100]))
  expect(shown()).toEqual(['↓2'])
})

it('asks for what’s missing also when the list starts over with the same newest message', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  const search = vi.spyOn(chat.reading, 'firstUnread')
  await load(lines(100, [60]).slice(80))
  expect(search).toHaveBeenCalledOnce()
})

it('goes on when nobody can say at first how far it was read', async () => {
  ;[isOffline, jumpsTo] = [true, 5]
  await open(lines(20))
  await scrollBy(20 * HEIGHT - VIEW - timeline().scrollTop)
  await wait(GIVE_UP_MS + ASK_AGAIN_MS)
  expect(told).toContain(true)
})

it.each([[1, 'before anything new came'], [2, 'after that']])('goes on from the end where somebody was, also if it’s slow to say how far it was read (%i: %s)', async when => {
  const late = Promise.withResolvers<string | null>()
  vi.spyOn(chat.reading, 'firstUnread').mockResolvedValueOnce(null).mockReturnValue(late.promise)
  await open(lines(100))
  await scrollBy(-400)
  if (when === 1) await act(async () => late.resolve(null))
  await load(lines(140))
  if (when === 2) await act(async () => late.resolve('$100'))
  told = []
  await scrollBy(whereIs(page.querySelector('[data-event="$110"]')!) + HEIGHT - VIEW)
  expect(isOnScreen(110)).toBe(true)
  expect(told).toEqual(['$110'])
})

describe('what somebody jumped over', () => {
  /** In steps, as by hand. */
  const scrollTo = async (n: number) => {
    const by = () => Math.min(timeline().scrollHeight - VIEW, n * HEIGHT) - timeline().scrollTop
    await act(async () => void timeline().dispatchEvent(new Event('wheel', {bubbles: true})))
    while (by()) await scrollBy(Math.sign(by()) * Math.min(400, Math.abs(by())))
  }

  it('stays new after @, and what’s read further down says nothing', async () => {
    unreadFrom = '$20'
    await open(lines(100, [60]))
    await press('@')
    await scrollTo(100)
    expect(isOnScreen(99)).toBe(true)
    expect(shown(), 'and ↓ is still there').toEqual(['↓27'])
    await load(lines(101, [60]))
    await pause()
    expect(told.at(-1), 'also when something new comes').toBe('$27')
  })

  it.each([60, 95])('stays new after a link, also if that leads to the end (to %i)', async to => {
    ;[unreadFrom, jumpsTo] = ['$20', to]
    await open(lines(100))
    await scrollTo(100)
    expect(told).toEqual([])
  })

  it('stays new when it’s known only later how far was read', async () => {
    const late = Promise.withResolvers<string>()
    ;[unreadFrom, jumpsTo] = [late.promise, 95]
    await open(lines(100))
    await act(async () => late.resolve('$20'))
    await pause()
    expect(told).toEqual([])
  })

  it('is read once they’ve scrolled through it, and all that they saw below with it', async () => {
    unreadFrom = '$20'
    await open(lines(100, [60]))
    await press('@')
    await scrollTo(80)
    await scrollTo(20)
    expect(told.at(-1)).toBe('$89')
    await scrollTo(100)
    expect(told.at(-1)).toBe(true)
  })

  it('is read once they’ve scrolled through it however fast', async () => {
    unreadFrom = '$20'
    await open(lines(100, [60]))
    await press('@')
    await scrollBy(-timeline().scrollTop)
    await scrollBy(100 * HEIGHT - VIEW)
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('is read with a tap on ↓, also if older ones are loaded only then', async () => {
    const [all, late] = [lines(100), Promise.withResolvers<string>()]
    ;[unreadFrom, jumpsTo] = [late.promise, 80]
    await open(all.slice(60))
    await press('↓')
    await load(all)
    await act(async () => late.resolve('$20'))
    await pause()
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('is read with a tap on ↓ at the end, too', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open(lines(100))
    expect(shown()).toEqual(['↓70'])
    await press('↓')
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('is read once they’ve written something', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open(lines(100))
    const mine = {mine: true, eventId: null}
    await load([...messages, line(100, {...mine, status: 'sending'})])
    await load([...lines(100), line(100, {mine: true})])
    await pause()
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('isn’t read by what they wrote before it came', async () => {
    await open(lines(100))
    const waiting = (status: string) => line(1000, {mine: true, eventId: null, status} as Partial<Message>)
    isLive = false
    await load([...lines(100), waiting('waiting')])
    ;[isLive, told] = [true, []]
    await load([...lines(140), waiting('sending')])
    await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
    await wait(2000)
    expect(told).not.toContain(true)
  })

  it('is the same with a message that was still being sent when the chat opened', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', null]
    await open([...lines(100), line(1000, {mine: true, eventId: null, status: 'sending'} as Partial<Message>)])
    await pause()
    expect(told).not.toContain(true)
  })

  it('stays new also if the browser or a key moves the view to a message out of sight', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 45]
    await open(lines(60))
    Element.prototype.scrollIntoView = function (this: Element) { timeline().scrollTop = 15 * HEIGHT }
    focusRow(page.querySelector<HTMLElement>('[data-event="$15"]')!)
    await pause()
    expect(isOnScreen(20)).toBe(true)
    expect(told.at(-1)).toBe('$24')
  })

  it.each([true, false])('isn’t what they read while achat was still finding out whether something was missed (something was: %s)', async wasMissed => {
    const late = Promise.withResolvers<boolean>()
    ;[missing, unreadFrom] = [late.promise, '$20']
    await open(lines(100))
    await scrollTo(60)
    expect(told).toEqual([])
    if (wasMissed) await load(lines(101))
    missing = null
    await act(async () => late.resolve(wasMissed))
    await wait(3000)
    await scrollTo(101)
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('isn’t the last one either, which was whole on the screen, once that’s cut off', async () => {
    ;[unreadFrom, jumpsTo, tall, tallBy] = ['$91', 99, 99, 200]
    await open(lines(100))
    expect(shown()).toEqual(['↓2'])
    await scrollBy(-timeline().scrollTop % HEIGHT - 150)
    expect([told.at(-1), isOnScreen(91)]).toEqual(['$99', true])
  })

  it('is told at once with ↓, because they may leave, also while a message of theirs is on its way', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open([...lines(100), line(1000, {mine: true, eventId: null, status: 'waiting'} as Partial<Message>)])
    await act(async () => buttons()[0].click())
    expect(told.at(-1)).toBe(true)
  })

  it('is told up to a mention among it with ↓ at the end', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open(lines(100, [60]))
    expect(shown(), 'the mention has a button of its own').toEqual(['@', '↓69'])
    await press('↓')
    expect([told.at(-1), shown()]).toEqual(['$59', ['@']])
  })

  it('keeps its number on ↓ when they scroll up to look for it', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open(lines(100))
    await scrollBy(-3 * HEIGHT)
    expect([shown(), buttons()[0].getAttribute('aria-label')]).toEqual([['↓67'], 'Go to the newest message, 67 new'])
  })

  it('is read as far as they were once they’ve gone up past all of it at once', async () => {
    ;[unreadFrom, jumpsTo] = ['$75', 95]
    await open(lines(100))
    await scrollBy(-timeline().scrollTop)
    expect(told.at(-1)).toBe('$99')
  })

  it('has nothing count that they wrote themselves in between', async () => {
    ;[unreadFrom, jumpsTo] = ['$20', 95]
    await open(lines(100).map((one, i) => (i >= 20 && i < 90 ? {...one, mine: true} : one)))
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('counts again once the chat is marked as unread from there', async () => {
    await open(lines(100), button({run: ({goToId}) => void goToId('$95')}) as never)
    await scrollTo(0)
    await press('↓')
    ;[unreadFrom, markedUnread, told] = ['$20', true, []]
    await load(messages)
    await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
    await pause()
    await press('x')
    expect([isOnScreen(99), told.at(-1)]).toEqual([true, '$27'])
  })
})

it('doesn’t bring back what was read elsewhere where it opened at a certain message', async () => {
  ;[unreadFrom, unread, jumpsTo] = ['$20', 80, 90]
  await open(lines(100, [30]))
  await scrollBy(-300)
  expect(shown()[0]).toBe('@')
  ;[unreadFrom, unread] = ['$70', 30]
  await load(messages)
  expect(shown()).toEqual([expect.stringMatching(/^↓/)])
  await press('↓')
  await load([...messages, line(100, {mine: true})])
  await pause()
  expect(shown()).toEqual([])
  expect(told.at(-1)).toBe(true)
})

it('counts a message that somebody jumped past once it’s changed to mention them', async () => {
  ;[unreadFrom, broken] = ['$20', new Error('offline')]
  await open(lines(100))
  await press('↓')
  await load(lines(100, [60]))
  expect(shown()).toEqual(['@'])
})

it('counts a long one as seen by going to it also in a very low window, as over a keyboard', async () => {
  ;[tall, unreadFrom, view] = [60, '$20', 95]
  await open(lines(100, [60]))
  await press('@')
  expect(shown()).toEqual([expect.stringMatching(/^↓/)])
})

it('isn’t misled by a message of one’s own that didn’t send, which stays last', async () => {
  const failed = line(1000, {eventId: null, mine: true, status: 'failed'})
  await open([...lines(100), failed])
  await scrollBy(-2000)
  await load([...lines(130, [110]), failed])
  expect(shown()).toEqual(['@', '↓30'])
  await press('↓')
  expect(told.at(-1)).toBe('$109')
})

it('knows of the mentions in between when the conversation opened at a certain message', async () => {
  unreadFrom = '$20'
  jumpsTo = 45
  await open(lines(100, [30, 80]))
  expect(isOnScreen(45)).toBe(true)
  expect(shown()).toEqual(['@2', expect.stringMatching(/^↓/)])
  await press('↓')
  expect(told).not.toContain(true)
})

it('has nothing count as read there before it’s known where the unread ones begin', async () => {
  const late = Promise.withResolvers<string>()
  ;[unreadFrom, jumpsTo] = [late.promise, 95]
  await open(lines(100, [30]))
  expect([isOnScreen(99), told, shown()]).toEqual([true, [], []])
  await act(async () => late.resolve('$20'))
  await pause()
  expect(shown()).toEqual(['@', '↓69'])
  expect(told).toEqual([])
})

it('still holds it back while the list starts over with the newest messages', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  const late = Promise.withResolvers<string>()
  unreadFrom = late.promise
  await load(lines(140, [60]).slice(100))
  await pause()
  expect(told).not.toContain(true)
  await act(async () => late.resolve('$60'))
  await load(lines(140, [60]))
  await pause()
  expect([shown()[0], told.includes(true)]).toEqual(['@', false])
  await press('@')
  expect(isOnScreen(60)).toBe(true)
})

it.each([
  ['deleted', (now: Message[]) => now.filter(({sentAt}) => sentAt !== 60)],
  ['changed so that it’s no mention', (now: Message[]) => now.map(message => (message.sentAt === 60 ? {...message, highlighted: false} : message))],
])('lets it go once it was %s, without anybody scrolling', async (_, how) => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  await load(how(lines(100, [60])))
  await act(() => vi.advanceTimersByTimeAsync(600))
  expect(shown()).toEqual([])
  expect(told.at(-1)).toBe(true)
})

it('doesn’t take the last bit of one for having seen it', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await scrollBy(61 * HEIGHT - 10 - timeline().scrollTop)
  expect(shown()[0]).toBe('@')
  await scrollBy(-20)
  expect(shown()[0]).toMatch(/^↓/)
})

it('tries again when the server couldn’t be told while a mention is held back', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  broken = new Error('offline')
  await press('↓')
  broken = null
  await act(() => vi.advanceTimersByTimeAsync(6000))
  expect(told.at(-1)).toBe('$59')
})

it('the second half of a double tap on ↓ doesn’t lead back up, though @ has moved there', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('↓')
  await press('@', 100)
  expect(isOnScreen(99)).toBe(true)
})

it('the second half of a double tap on @ at the end doesn’t lead back down, though ↓ has come to where it was', async () => {
  unreadFrom = '$20'
  await open(lines(100, [30, 60]))
  await press('↓')
  expect(shown()).toEqual(['@2'])
  await press('@')
  await press('↓', 100)
  expect(isOnScreen(30)).toBe(true)
})

it('↓ works at once after @ has led to the last mention, because it stays where it was', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('@')
  await press('↓', 100)
  expect(isOnScreen(99)).toBe(true)
})

it('asks a button again after every change of the chat, and says why it didn’t work', async () => {
  let text = 'one'
  await open(lines(20), button({show: () => ({text, label: text}), run: () => { throw new Error('That can’t be done here.') }}) as never)
  expect(shown()).toEqual(['one'])
  text = 'two'
  await load(messages)
  expect(shown()).toEqual(['two'])
  await press('two')
  expect(page.querySelector('.toast')?.textContent).toBe('That can’t be done here.')
})

it('gives an extension nothing that it could change, and goes nowhere for a message it made up', async () => {
  const loadBackTo = vi.spyOn(chat.history, 'loadBackTo')
  let given: readonly Message[] = []
  unreadFrom = '$20'
  await open(lines(100, [60]), button({run: ({mentions, goTo}) => {
    given = mentions
    goTo({eventId: '$made-up'} as Message)
  }}) as never)
  await press('x')
  expect(Object.isFrozen(given)).toBe(true)
  expect(loadBackTo).not.toHaveBeenCalled()
})

it('a button can lead to any message by its id, with a way back', async () => {
  await open(lines(100), button({run: ({goToId}) => void goToId('$30')}) as never)
  await press('x')
  expect(isOnScreen(30)).toBe(true)
  await press('↓ Back')
  expect(isOnScreen(99)).toBe(true)
})

it('and to one with unread ones before it, which stay new', async () => {
  unreadFrom = '$20'
  const went = vi.fn()
  await open(lines(100), button({run: async ({goToId}) => went(await goToId('$60'))}) as never)
  await press('x')
  expect(went).toHaveBeenCalledWith(true)
  expect([isOnScreen(60), told.at(-1)]).toEqual([true, '$27'])
})

it('counts one that’s longer than the screen as seen once it begins there', async () => {
  tall = 60
  unreadFrom = '$20'
  await open(lines(100, [60]))
  await press('@')
  expect(shown()).toEqual([expect.stringMatching(/^↓/)])
})

it('knows of a mention also when the first unread message is found only after somebody has done something', async () => {
  const late = Promise.withResolvers<string>()
  unreadFrom = late.promise
  await open(lines(100, [30]))
  await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
  await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
  await pause()
  expect(shown()).toEqual([])
  await act(async () => late.resolve('$20'))
  await pause()
  expect(shown()[0]).toBe('@')
})

it('has nothing count as read when somebody touches it before the first unread message is found', async () => {
  const late = Promise.withResolvers<string>()
  unreadFrom = late.promise
  await open(lines(100))
  await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
  await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
  await pause()
  expect([isOnScreen(99), told]).toEqual([true, []])
  await act(async () => late.resolve('$20'))
  await pause()
  expect(told, 'nor what nobody has seen').toEqual([])
  await press('↓')
  expect(told.at(-1)).toBe(true)
})

it('one that comes while somebody is at the end is seen at once', async () => {
  await open(lines(20))
  await load(lines(21, [20]))
  await pause()
  expect(shown()).toEqual([])
  expect(told.at(-1)).toBe(true)
})

it('the second half of a double tap doesn’t go on to the next one', async () => {
  unreadFrom = '$20'
  await open(lines(100, [60, 80]))
  await press('@')
  await press('@', 100)
  expect(isOnScreen(60)).toBe(true)
  await press('↓', 100)
  expect(isOnScreen(99), 'but another button works at once').toBe(true)
  await press('@')
  expect(isOnScreen(80)).toBe(true)
})

it('somebody can change what a button says, or take one away', async () => {
  const quiet = change<TimelineButton, TimelineButton>(timelineButtonsFacet, 'newest', original => ({...original, show: at => {
    const shows = original.show(at)
    return shows && {...shows, count: 0}
  }}))
  unreadFrom = '$20'
  await open(lines(100, [60]), quiet, change(timelineButtonsFacet, 'next-mention', () => null))
  expect(shown()).toEqual(['↓'])
})

describe('what comes during a press doesn’t show yet, and still', () => {
  const tell = (type: string) => act(async () => void timeline().dispatchEvent(new Event(type, {bubbles: true})))
  const isAtEnd = () => timeline().scrollTop + VIEW === rows().length * HEIGHT
  /** Two in a row with no click, so that nothing moves for longer than one press can do that. */
  const pressLong = async (during: () => Promise<void>) => {
    await tell('pointerdown')
    await wait(100)
    await during()
    for (let i = 0; i < 2; i++) {
      await wait(800)
      await tell('pointerup')
      await wait(100)
      await tell('pointerdown')
    }
    await tell('pointercancel')
  }

  it('one’s own message is gone to, also when it has been sent before that', async () => {
    unreadFrom = '$20'
    await open(lines(100))
    await tell('pointerdown')
    await load([...lines(100), line(100, {mine: true, eventId: null, status: 'sending'})])
    await load([...lines(100), line(100, {mine: true})])
    expect(isOnScreen(20), 'not under the finger').toBe(true)
    await tell('pointercancel')
    expect(rows()).toHaveLength(101)
    expect(isAtEnd()).toBe(true)
    expect(page.querySelector('.unread-line')).toBeNull()
  })

  it('one’s own message doesn’t take somebody away from where that press leads', async () => {
    await open(lines(100), timelineButtonsFacet.of({id: 'there', show: () => ({text: 'There', label: 'There'}), run: ({goTo}) => goTo(line(50))}) as never)
    await tell('pointerdown')
    await load([...lines(100), line(100, {mine: true, eventId: null, status: 'sending'})])
    await load([...lines(100), line(100, {mine: true})])
    await press('There')
    expect(rows().at(-1)!.getAttribute('data-event')).toBe('$100')
    expect(isOnScreen(50)).toBe(true)
  })

  it('one’s own message is forgotten in time if it never shows', async () => {
    await open(lines(100))
    await scrollBy(-2000)
    await tell('pointerdown')
    await load([...lines(100), line(100, {mine: true, eventId: null, status: 'sending'})])
    await load(lines(100))
    await tell('pointercancel')
    await wait(LANDING_MS)
    await load(lines(101))
    expect(rows().at(-1)!.getAttribute('data-event')).toBe('$100')
    expect(isAtEnd()).toBe(false)
  })

  it('one’s own message is gone to again when it’s sent once more', async () => {
    const own = (status: Message['status']) => load([...lines(100), line(100, {mine: true, eventId: null, status})])
    await open(lines(100))
    for (let time = 0; time < 2; time++) {
      await scrollBy(-2000)
      await own('sending')
      expect(isAtEnd()).toBe(true)
      await own('failed')
    }
  })

  it('the conversation opens at the first unread message', async () => {
    const late = Promise.withResolvers<string>()
    unreadFrom = late.promise
    await open(lines(100).slice(90))
    await pressLong(async () => {
      await load(lines(100))
      await act(async () => late.resolve('$20'))
    })
    await pause()
    expect(isOnScreen(20)).toBe(true)
    expect(told).not.toContain(true)
  })

  it('a message is gone to that was found meanwhile', async () => {
    const late = Promise.withResolvers<{id: string; around: null}>()
    vi.spyOn(chat.history, 'find').mockReturnValueOnce(late.promise)
    jumpsTo = 20
    await open(lines(100).slice(90))
    await pressLong(async () => {
      await load(lines(100))
      await act(async () => late.resolve({id: '20', around: null}))
    })
    expect(isOnScreen(20)).toBe(true)
    expect(page.textContent).not.toContain(NOT_FOUND)
  })

  it('a button can lead to it', async () => {
    await open(lines(100), timelineButtonsFacet.of({id: 'last', show: () => ({text: 'Last', label: 'Last'}), run: ({chat, goTo}) => goTo(chat.messages('!r').at(-1)!)}) as never)
    await scrollBy(-2000)
    await tell('pointerdown')
    await load(lines(101))
    await press('Last')
    expect(isOnScreen(100)).toBe(true)
  })
})

describe('a conversation that’s open on a screen without anybody in front of it', () => {
  const comeBack = async () => {
    await act(async () => void dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift'})))
    await pause()
  }

  it('has nothing count as read that comes then, and opens there for who comes back', async () => {
    await open(lines(20))
    await wait(THERE_MS)
    told = []
    await load(lines(60))
    await wait(2000)
    expect(told).toEqual([])
    await comeBack()
    expect([isOnScreen(20), told.at(-1)], 'the first one that was missed, and only what’s on the screen').toEqual([true, '$27'])
  })

  it('nor what comes into a short one, where all of it is in sight', async () => {
    await open(lines(3))
    await wait(THERE_MS)
    told = []
    await load(lines(5, [4]))
    await wait(2000)
    expect(told).toEqual([])
    expect(shown(), 'a mention that nobody has seen').toEqual(['@'])
    await comeBack()
    expect([told.at(-1), shown()]).toEqual([true, []])
  })

  it('draws the line only once the press that says they’re back is over', async () => {
    await open(lines(3))
    await wait(THERE_MS)
    await load(lines(5))
    const press = (type: string) => act(async () => {
      dispatchEvent(new Event(type))
      await vi.advanceTimersByTimeAsync(20)
    })
    const isDrawn = () => page.querySelector('.unread-line') !== null
    await press('pointerdown')
    await press('pointerup')
    expect(isDrawn(), 'or what they press would move away').toBe(false)
    await press('click')
    await pause()
    expect(isDrawn()).toBe(true)
  })

  it('has nothing count that comes after the browser only said that it’s visible', async () => {
    await open(lines(20))
    visible = 'hidden'
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    vi.stubGlobal('requestAnimationFrame', () => 0) // as in Chrome on Android, if achat never came up after a tap
    visible = 'visible'
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    told = []
    await load(lines(21))
    await wait(2000)
    expect(told).toEqual([])
  })
})

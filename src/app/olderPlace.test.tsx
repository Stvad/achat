import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {timelineButtonsFeature} from '@/features/timelineButtons'
import {AppProvider, RoomProvider, useJump} from './context'
import {Conversation} from './Conversation'
import {aroundHref, panelHref, roomHref, routeNow, threadHref, useRoute} from './route'
import {HALF_TO_HALF_MS, passTime, stopClock} from './settled.testing'
import {GO_TO_NEWEST} from './shortcuts/focus'

// The room's two lists: the newest messages, and those around an old one, with its address.

const NOT_FOUND = 'Couldn’t find that message.'
const ROOM = '!r'
const line = (id: string, more: Partial<Message> = {}) => ({
  id, eventId: `$${id}`, roomId: ROOM, senderId: '@a', senderName: 'Ada', sentAt: 1, mine: false, kind: 'm.text', body: id,
  caption: null, content: {}, status: 'sent', reactions: [], seenBy: [], threadId: null, ...more,
}) as unknown as Message
let newest: Message[]
/** What there is around each old message. */
let places: Record<string, Message[]>
let unread: number
let quietNews: boolean
let hasNewer: boolean
let firstUnread: string | null
let threadId: () => string | null
let version = 0
const listeners = new Set<() => void>()
const change = (by: () => void) => act(async () => {
  by()
  version++
  listeners.forEach(listener => listener())
})
const loadOlder = vi.fn(async () => {})
const loadNewer = vi.fn(async () => {})
const markRead = vi.fn(async () => {})
const has = (list: Message[] | undefined, eventId: string) => list?.find(message => message.eventId === eventId)
let find: (here: string | null, eventId: string) => Promise<{id: string; around: string | null}>
const known = new Map<string | null, ChatApi>()
/** Nobody looks at what's in there. */
const thread = standIn({threads: {here: '$t'}})
const chatAt = (here: string | null): ChatApi => {
  const chat = known.get(here) ?? standIn({
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version, live: () => true, room: () => ({unreadInRoom: unread, quietNews}), messages: () => (here === null ? newest : places[here] ?? []),
    history: {hasOlder: () => true, hasNewer: () => here !== null && hasNewer, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadOlder, loadNewer,
      loadBackTo: async (_: string, eventId: string) => {
        if (!has(newest, eventId)) throw new Error('gone')
        return eventId
      }, find: (_: string, eventId: string) => find(here, eventId)},
    reading: {position: async () => { throw new Error('offline') }, firstUnread: async () => firstUnread, missed: () => null, markRead},
    threads: {here: null, of: async () => threadId(), in: () => thread},
    identities: {mayWrite: () => true, others: () => null},
    around: {here, in: (_: string, eventId: string) => chatAt(eventId)},
    happenings: () => [], replaced: {before: () => null},
  })
  known.set(here, chat)
  return chat
}

/** Those that load more at an end once it comes near. */
const watching = new Set<object>()
let jump: ReturnType<typeof useJump>
const Room = () => {
  const {roomId, around} = useRoute()
  jump = useJump()
  return roomId && <Conversation roomId={ROOM} around={around} covered={false} textBox={false} />
}
const runtime = resolveFacetRuntimeSync([timelineButtonsFeature])
let page: HTMLElement
let root: Root
const go = (href: string) => act(async () => {
  history.pushState(null, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
})
const open = async (href: string) => {
  await go('#/')
  await go(href)
  await act(async () => root.render(<AppProvider chat={chatAt(null)} runtime={runtime}><RoomProvider value={ROOM}><Room /></RoomProvider></AppProvider>))
}
const shown = () => [...page.querySelectorAll('.message .text')].map(text => text.textContent)
const isOld = () => !!page.querySelector('.older-place')
const button = (label: string) => page.querySelector<HTMLElement>(`button[aria-label^="${label}"]`)
const toNewest = () => button('Go to the newest message')
const old = (eventId: string) => aroundHref(roomHref(ROOM), eventId)

beforeEach(() => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  watching.clear()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private tell: (entries: {isIntersecting: boolean}[]) => void) {}
    observe(edge: Element) {
      if (edge.matches('.edge')) watching.add(this)
      this.tell([{isIntersecting: true}])
    }
    disconnect() { watching.delete(this) }
  })
  Element.prototype.animate = vi.fn()
  for (const load of [loadOlder, loadNewer]) load.mockReset().mockReturnValue(new Promise(() => {}))
  markRead.mockClear()
  known.clear()
  quietNews = false
  firstUnread = null
  threadId = () => null
  ;[newest, places, unread, hasNewer] = [[line('8'), line('9')], {$2: [line('1'), line('2'), line('3')]}, 0, true]
  find = async (here, eventId) => {
    const at = here !== null && has(places[here], eventId) ? here : has(newest, eventId) ? null : eventId
    const message = has(at === null ? newest : places[at], eventId)
    if (!message) throw new Error('That message isn’t there any more.')
    return {id: message.id, around: at}
  }
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('a jump changes the address to the place where the message is, and back to the newest for one of those', async () => {
  await open(roomHref(ROOM))
  expect(isOld()).toBe(false)
  await act(() => jump(ROOM, '$2'))
  expect(location.hash).toBe(old('$2'))
  await vi.waitFor(() => act(async () => expect([shown(), isOld()]).toEqual([['1', '2', '3'], true])))
  await act(() => jump(ROOM, '$3'))
  expect(location.hash, 'it’s here too').toBe(old('$2'))
  vi.spyOn(history, 'back').mockImplementation(() => void go(roomHref(ROOM)))
  await act(() => jump(ROOM, '$9'))
  expect(location.hash).toBe(roomHref(ROOM))
  expect([shown(), isOld()]).toEqual([['8', '9'], false])
})

it('a link to an old message leaves no step behind, so that going back leads to where the link was', async () => {
  await open('#/')
  const entries = history.length
  await act(() => jump(ROOM, '$2', {replace: true}))
  await vi.waitFor(() => act(async () => expect(isOld()).toBe(true)))
  expect([location.hash, history.length]).toEqual([old('$2'), entries])
})

it('loads more at both ends only once it’s at the message', async () => {
  const found = Promise.withResolvers<{id: string; around: string | null}>()
  find = () => found.promise
  await open(old('$2'))
  expect(loadOlder).not.toHaveBeenCalled()
  expect(loadNewer).not.toHaveBeenCalled()
  await act(async () => found.resolve({id: '2', around: '$2'}))
  expect(loadOlder).toHaveBeenCalledOnce()
  expect(loadNewer).toHaveBeenCalledOnce()
})

it('shows the newest instead when its message is gone, and says so', async () => {
  await open(old('$gone'))
  expect(location.hash).toBe(roomHref(ROOM))
  expect(shown()).toEqual(['8', '9'])
  expect(page.querySelector('.toast')?.textContent).toContain(NOT_FOUND)
})

it('stays when another message can’t be found from there', async () => {
  await open(old('$2'))
  await act(() => jump(ROOM, '$gone'))
  expect(location.hash).toBe(old('$2'))
  expect(page.querySelector('.toast')?.textContent).toContain(NOT_FOUND)
})

it('keeps the thread open that’s beside it', async () => {
  await open(threadHref(ROOM, '$t'))
  await act(() => jump(ROOM, '$2', {replace: true}))
  await go(threadHref(ROOM, '$t'))
  expect(routeNow()).toMatchObject({around: '$2', threadId: '$t'})
  await act(async () => toNewest()!.click())
  expect(location.hash).toBe(threadHref(ROOM, '$t'))
})

it('says on the button how many new ones there are, which leads to them', async () => {
  await open(old('$2'))
  expect(toNewest()?.getAttribute('aria-label')).toBe('Go to the newest message')
  await change(() => {
    newest = [...newest, line('10')]
    unread = 1
  })
  expect(shown()).toEqual(['1', '2', '3'])
  expect(toNewest()?.getAttribute('aria-label')).toBe('Go to the newest message, 1 new')
  await act(async () => toNewest()!.click())
  expect([location.hash, shown()]).toEqual([roomHref(ROOM), ['8', '9', '10']])
})

it('says that there’s something new also where nobody is told of it', async () => {
  await open(old('$2'))
  await change(() => { quietNews = true })
  expect(toNewest()?.getAttribute('aria-label')).toBe('Go to the newest message. There’s something new')
  expect(toNewest()?.querySelector('.badge.dot')).not.toBeNull()
})

it('leaves only once for a double tap on the button', async () => {
  await open(roomHref(ROOM))
  await go(old('$2'))
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  await act(async () => toNewest()!.click())
  await act(async () => toNewest()!.click())
  expect(back).toHaveBeenCalledOnce()
})

it('leaves only once for two things sent one after the other', async () => {
  const sending = (id: string) => line(id, {eventId: null, mine: true, status: 'sending'})
  await open(roomHref(ROOM))
  await go(old('$2'))
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  await change(() => { newest = [...newest, sending('10')] })
  await change(() => { newest = [...newest, sending('11')] })
  expect(back).toHaveBeenCalledOnce()
})

it('stays at the first unread message for a double tap on the button', async () => {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1000)
  await open(old('$2'))
  firstUnread = '$8'
  await act(async () => toNewest()!.click())
  expect(location.hash).toBe(roomHref(ROOM))
  const scroller = page.querySelector('.timeline')!
  await act(async () => {
    scroller.scrollTop = 500
    scroller.dispatchEvent(new Event('scroll'))
  })
  passTime(HALF_TO_HALF_MS)
  await act(async () => toNewest()!.click())
  expect(scroller.scrollTop).toBe(500)
})

it('goes on only once, however often that’s tapped while it’s looking', async () => {
  const there = Promise.withResolvers<string>()
  hasNewer = false
  await open(roomHref(ROOM))
  await go(old('$2'))
  chatAt(null).history.loadBackTo = () => there.promise
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  const chip = page.querySelector<HTMLElement>('.edge .chip')!
  await act(async () => chip.click())
  await act(async () => chip.click())
  await act(async () => there.resolve('2'))
  expect(back).toHaveBeenCalledOnce()
})

it('leaves a photo open that somebody opened while it was looking, and goes there after it', async () => {
  await open(roomHref(ROOM))
  const found = Promise.withResolvers<{id: string; around: string | null}>()
  const usual = find
  find = () => found.promise
  await act(() => jump(ROOM, '$2'))
  await go(panelHref(ROOM, 'photo', '$8'))
  find = usual
  markRead.mockClear()
  await act(async () => found.resolve({id: '2', around: '$2'}))
  expect(location.hash).toBe(panelHref(ROOM, 'photo', '$8'))
  await go(roomHref(ROOM))
  expect(location.hash).toBe(old('$2'))
  expect(markRead, 'nobody has seen the newest').not.toHaveBeenCalled()
})

it('leaves a photo open also while it goes on to the newest', async () => {
  const there = Promise.withResolvers<string>()
  hasNewer = false
  await open(old('$2'))
  chatAt(null).history.loadBackTo = () => there.promise
  await act(async () => page.querySelector<HTMLElement>('.edge .chip')!.click())
  const photo = aroundHref(panelHref(ROOM, 'photo', '$1'), '$2')
  await go(photo)
  await act(async () => there.resolve('2'))
  expect(location.hash).toBe(photo)
  await go(old('$2'))
  expect(location.hash).toBe(roomHref(ROOM))
})

it('still looks for the first unread message when the one asked for turns out to be in a thread', async () => {
  let asked = 0
  threadId = () => (asked++ ? '$t' : null)
  firstUnread = '$8'
  find = async () => { throw new Error('That message isn’t there any more.') }
  await open('#/')
  await act(() => jump(ROOM, '$reply'))
  await vi.waitFor(() => act(async () => expect(location.hash).toBe(threadHref(ROOM, '$t'))))
  expect(page.querySelector('.toast')?.textContent ?? '').not.toContain(NOT_FOUND)
  expect(page.querySelector('.unread-line')?.nextElementSibling?.getAttribute('data-event')).toBe('$8')
})

it('goes on loading at both ends while it looks for another message', async () => {
  await open(old('$2'))
  find = () => new Promise(() => {})
  await act(() => jump(ROOM, '$far'))
  expect(page.querySelector('.toast.waiting')).not.toBeNull()
  expect(watching.size, 'one for each end').toBe(2)
})

it('goes to the newest when something is sent, not for what was on its way before', async () => {
  const sending = (id: string) => line(id, {eventId: null, mine: true, status: 'sending'})
  newest = [...newest, sending('10')]
  await open(old('$2'))
  await change(() => {})
  expect(isOld()).toBe(true)
  await change(() => { newest = [line('9'), line('10'), sending('11')] })
  expect([location.hash, shown()]).toEqual([roomHref(ROOM), ['9', '10', '11']])
})

it('doesn’t go there for what was waiting to be sent when it opened, though that’s known only later', async () => {
  const all = newest
  newest = []
  await open(old('$2'))
  await change(() => { newest = [...all, line('10', {eventId: null, mine: true, status: 'waiting'})] })
  await change(() => { newest = [...all, line('10', {eventId: null, mine: true, status: 'sending'})] })
  expect(isOld()).toBe(true)
})

describe('while a jump is still looking', () => {
  const sending = (id: string) => line(id, {eventId: null, mine: true, status: 'sending'})
  let answer: () => Promise<void>
  /** From now on nothing is found until `answer`. */
  const holdBack = () => {
    const [found, findIt] = [Promise.withResolvers<void>(), find]
    find = async (here, eventId) => {
      await found.promise
      return findIt(here, eventId)
    }
    answer = () => act(async () => found.resolve())
  }
  const ask = async (from = roomHref(ROOM)) => {
    await open(from)
    holdBack()
    await act(() => jump(ROOM, '$2'))
    expect(page.querySelector('.toast.waiting')).not.toBeNull()
  }
  const isOff = async (at = roomHref(ROOM)) => {
    expect(page.querySelector('.toast'), 'nothing says that it’s looking, or that it failed').toBeNull()
    await answer()
    expect(location.hash).toBe(at)
  }
  /** jsdom has no layout, so the view is what this says. */
  const scrollTo = (top: number, {byHand = true} = {}) => act(async () => {
    const view = page.querySelector('.timeline')!
    if (byHand) view.dispatchEvent(new Event('wheel', {bubbles: true}))
    view.scrollTop = top
    view.dispatchEvent(new Event('scroll', {bubbles: true}))
  })

  it('sending something calls it off, because that doesn’t show in an older place', async () => {
    await ask()
    await change(() => { newest = [...newest, sending('10')] })
    await isOff()
    expect(shown()).toEqual(['8', '9', '10'])
  })

  it('what was on its way before doesn’t, nor when that has arrived', async () => {
    newest = [...newest, sending('10')]
    await ask()
    await change(() => { newest = [line('8'), line('9'), line('10', {mine: true})] })
    await answer()
    expect(location.hash).toBe(old('$2'))
  })

  it('sending also does before it’s known where the message is', async () => {
    await open(roomHref(ROOM))
    const thread = Promise.withResolvers<string | null>()
    threadId = () => thread.promise as never
    let jumping: Promise<void>
    await act(async () => { jumping = jump(ROOM, '$2') })
    await change(() => { newest = [...newest, sending('10')] })
    await act(async () => {
      thread.resolve(null)
      await jumping
    })
    expect(location.hash).toBe(roomHref(ROOM))
  })

  it('the way to the newest calls it off', async () => {
    await ask()
    await act(async () => { page.querySelector('.timeline')!.dispatchEvent(new CustomEvent(GO_TO_NEWEST)) })
    await isOff()
  })

  it('so does scrolling, also in an older place, but not opening something else', async () => {
    await ask()
    await act(async () => { page.querySelector('.timeline')!.dispatchEvent(new Event('pointerdown', {bubbles: true})) })
    expect(page.querySelector('.toast.waiting')).not.toBeNull()
    await scrollTo(300)
    await isOff()
    places.$5 = [line('5')]
    await ask(old('$5'))
    await scrollTo(100)
    await isOff(old('$5'))
  })

  it('scrolling before an older place is at its message doesn’t keep it from going there', async () => {
    const found = Promise.withResolvers<{id: string; around: string | null}>()
    find = () => found.promise
    await open(old('$2'))
    await scrollTo(100)
    expect(loadOlder, 'nor load more where nobody wants to be').not.toHaveBeenCalled()
    await act(async () => found.resolve({id: '2', around: '$2'}))
    expect(loadOlder).toHaveBeenCalledOnce()
  })

  it('what was scrolled before and still goes on doesn’t call it off', async () => {
    await open(roomHref(ROOM))
    await scrollTo(500)
    holdBack()
    await act(() => jump(ROOM, '$2'))
    await scrollTo(400, {byHand: false})
    await answer()
    expect(location.hash).toBe(old('$2'))
  })

  it('nor does it while achat finds out in which thread the message is, after the tap that asked for it', async () => {
    await open(roomHref(ROOM))
    await scrollTo(500)
    const inThread = Promise.withResolvers<string | null>()
    threadId = () => inThread.promise as unknown as null
    await act(async () => void jump(ROOM, '$2'))
    await scrollTo(400, {byHand: false})
    await act(async () => inThread.resolve(null))
    expect(location.hash).toBe(old('$2'))
  })

  it('a room that was opened for it still goes there after scrolling, and nothing unread counts as read before', async () => {
    firstUnread = '$8'
    const found = Promise.withResolvers<{id: string; around: string | null}>()
    find = () => found.promise
    await open('#/')
    await act(() => jump(ROOM, '$2'))
    await vi.waitFor(() => act(async () => expect(page.querySelector('.toast.waiting')).not.toBeNull()))
    for (const top of [300, 200, 100]) await scrollTo(top)
    expect(markRead).not.toHaveBeenCalled()
    await act(async () => found.resolve({id: '2', around: '$2'}))
    expect(location.hash).toBe(old('$2'))
  })
})

it('at the end leads on to the same message among the newest, if it’s there', async () => {
  hasNewer = false
  places.$2 = [line('2'), line('8')]
  await open(old('$2'))
  const chip = () => page.querySelector<HTMLElement>('.edge .chip')!
  expect(chip().textContent).toBe('Go on to the newest messages')
  await act(async () => chip().click())
  expect(location.hash).toBe(roomHref(ROOM))
  expect(vi.mocked(Element.prototype.animate).mock.contexts.map(row => (row as Element).getAttribute('data-event'))).toEqual(['$2', '$8'])
})

/** Nothing is laid out here, so every message gets the same height. */
const layOut = () => {
  const [HEIGHT, VIEW] = [50, 500]
  const rows = () => [...page.querySelectorAll('.timeline .message')]
  const topOf = (row: Element) => rows().indexOf(row) * HEIGHT - page.querySelector('.timeline')!.scrollTop
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => rows().length * HEIGHT)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('.message') ? new DOMRect(0, topOf(this), 300, HEIGHT) : new DOMRect(0, 0, 300, VIEW)
  })
  return {topOf: (eventId: string) => topOf(page.querySelector(`[data-event="${eventId}"]`)!)}
}
const lines = (from: number, to: number) => Array.from({length: to - from}, (_, i) => line(`${from + i}`))
const wayBack = () => button('Back to where you were')
const scrollTo = (top: number) => act(async () => {
  const timeline = page.querySelector('.timeline')!
  timeline.scrollTop = top
  timeline.dispatchEvent(new Event('scroll', {bubbles: true}))
})
const at = (eventId: string) => vi.waitFor(async () => {
  await act(async () => {})
  expect([location.hash, isOld(), page.querySelector('.toast')?.textContent]).toEqual([old(eventId), true, undefined])
})
const goesBack = () => vi.spyOn(history, 'back').mockImplementation(() => void go(roomHref(ROOM)))

it('after a quote, the button leads from there back to the same place, and doesn’t make a message there stand out', async () => {
  const {topOf} = layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await scrollTo(1030)
  const before = topOf('$125')
  await act(() => jump(ROOM, '$2'))
  await at('$2')
  expect([wayBack()?.getAttribute('aria-label'), toNewest()]).toEqual(['Back to where you were', null])
  await change(() => {
    newest = lines(100, 170)
    unread = 10
  })
  expect(wayBack()?.getAttribute('aria-label')).toBe('Back to where you were, 10 new')
  goesBack()
  vi.mocked(Element.prototype.animate).mockClear()
  await act(async () => wayBack()!.click())
  expect([location.hash, isOld(), topOf('$125')]).toEqual([roomHref(ROOM), false, before])
  expect(Element.prototype.animate).not.toHaveBeenCalled()
  passTime(HALF_TO_HALF_MS)
  await act(async () => toNewest()!.click())
  expect(topOf('$125'), 'that was the second half of a double tap').toBe(before)
})

it('and still does after another old message from there', async () => {
  const {topOf} = layOut()
  newest = lines(100, 160)
  places.$far = [line('far')]
  await open(roomHref(ROOM))
  await scrollTo(1030)
  const before = topOf('$125')
  await act(() => jump(ROOM, '$2'))
  await at('$2')
  await act(() => jump(ROOM, '$far'))
  await at('$far')
  goesBack()
  await act(async () => wayBack()!.click())
  expect([isOld(), topOf('$125')]).toEqual([false, before])
})

it('has the way out also while it looks for the message', async () => {
  layOut()
  places.$2 = lines(1, 60)
  find = () => new Promise(() => {})
  await open(old('$2'))
  expect(toNewest()).not.toBeNull()
})

it('counts nothing as new that’s only loaded there, mentions neither', async () => {
  layOut()
  const seen = new Set<string>()
  places.$2 = lines(1, 20)
  await open(old('$2'))
  await at('$2')
  const look = new MutationObserver(() => page.querySelectorAll('.timeline-buttons button').forEach(one => seen.add(one.getAttribute('aria-label')!)))
  look.observe(page, {subtree: true, childList: true, attributes: true})
  await change(() => { places.$2 = [...lines(1, 20), ...lines(20, 40).map(message => ({...message, highlighted: true}))] })
  await scrollTo(300)
  look.disconnect()
  expect([[...seen], [...page.querySelectorAll('.timeline-buttons button')].map(one => one.getAttribute('aria-label'))]).toEqual([['Go to the newest message'], ['Go to the newest message']])
})

it('without a word when that place is gone by then', async () => {
  layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await scrollTo(1030)
  await act(() => jump(ROOM, '$2'))
  await at('$2')
  await change(() => { newest = lines(150, 160) })
  threadId = () => '$t'
  goesBack()
  await act(async () => wayBack()!.click())
  await act(async () => {})
  expect(location.hash, 'nor in a thread').toBe(roomHref(ROOM))
  expect(page.querySelector('.toast')).toBeNull()
})

it('nor when it goes between being found and being drawn', async () => {
  layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await scrollTo(1030)
  await act(() => jump(ROOM, '$2'))
  await at('$2')
  find = async () => ({id: 'gone', around: null})
  goesBack()
  await act(async () => wayBack()!.click())
  const words = new Set<string>()
  await vi.waitFor(async () => {
    await act(async () => {})
    const toast = page.querySelector('.toast')?.textContent
    if (toast) words.add(toast)
    expect(toast).toBeUndefined()
  }, 3000)
  expect([...words]).toEqual(['Loading messages…'])
})

it('leaves no button behind that leads nowhere, when the old message is gone by the time it’s to be shown', async () => {
  layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await scrollTo(1030)
  const findIt = find
  let asked = 0
  find = (here, eventId) => (asked++ === 0 ? findIt(here, eventId) : Promise.reject(new Error('That message isn’t there any more.')))
  goesBack()
  await act(() => jump(ROOM, '$2'))
  await vi.waitFor(async () => {
    await act(async () => {})
    expect([location.hash, isOld()]).toEqual([roomHref(ROOM), false])
  })
  await scrollTo(1030)
  expect([wayBack(), !!toNewest()]).toEqual([null, true])
})

it('there’s no way back but to the newest from an address, as a link or a search result has', async () => {
  layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await act(() => jump(ROOM, '$2', {replace: true}))
  await at('$2')
  expect([wayBack(), !!toNewest()]).toEqual([null, true])
})

it('shows the newest message there when only that came meanwhile, and there’s nothing left to tell of it', async () => {
  const {topOf} = layOut()
  newest = lines(100, 160)
  await open(roomHref(ROOM))
  await scrollTo(2500)
  await act(() => jump(ROOM, '$2'))
  await at('$2')
  await change(() => { newest = lines(100, 161) })
  goesBack()
  await act(async () => wayBack()!.click())
  await act(async () => {})
  expect([isOld(), topOf('$160'), toNewest()]).toEqual([false, 450, null])
})

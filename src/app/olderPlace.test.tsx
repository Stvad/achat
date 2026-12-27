import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, RoomProvider, useJump} from './context'
import {Conversation} from './Conversation'
import {aroundHref, panelHref, roomHref, routeNow, threadHref, useRoute} from './route'

// The room's two lists: the newest messages, and those around an old one, with its address.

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
const thread = {threads: {here: '$t'}, drafts: createDevice().reopen()} as unknown as ChatApi
const chatAt = (here: string | null): ChatApi => {
  const chat = known.get(here) ?? {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version, room: () => ({unreadInRoom: unread, quietNews}), messages: () => (here === null ? newest : places[here] ?? []),
    history: {hasOlder: () => true, hasNewer: () => here !== null && hasNewer, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadOlder, loadNewer,
      loadBackTo: async (_: string, eventId: string) => { if (!has(newest, eventId)) throw new Error('gone') }, find: (_: string, eventId: string) => find(here, eventId)},
    reading: {firstUnread: async () => firstUnread, missed: () => null, markRead},
    threads: {here: null, of: async () => threadId(), in: () => thread},
    identities: {mayWrite: () => true, others: () => null},
    around: {here, in: (_: string, eventId: string) => chatAt(eventId)},
    drafts: createDevice().reopen(),
  } as unknown as ChatApi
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
const runtime = resolveFacetRuntimeSync([])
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
const toNewest = () => page.querySelector<HTMLElement>('.to-newest')
const old = (eventId: string) => aroundHref(roomHref(ROOM), eventId)

beforeEach(() => {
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
  expect(page.querySelector('.toast')?.textContent).toMatch(/Couldn’t find/)
})

it('stays when another message can’t be found from there', async () => {
  await open(old('$2'))
  await act(() => jump(ROOM, '$gone'))
  expect(location.hash).toBe(old('$2'))
  expect(page.querySelector('.toast')?.textContent).toMatch(/Couldn’t find/)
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
  expect(page.querySelector('.toast')?.textContent ?? '').not.toMatch(/Couldn’t find/)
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

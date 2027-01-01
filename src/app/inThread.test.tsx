import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message, Reminder} from '@/chat/api'
import {standIn, type SomeChat} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from '@/features/media'
import {placesFeature} from '@/features/places'
import {remindersFeature} from '@/features/reminders'
import {repliesFeature} from '@/features/replies'
import {threadsFeature} from '@/features/threads'
import {unsentFeature} from '@/features/unsent'
import {voiceFeature} from '@/features/voice'
import type {Capture} from '@/features/voice/recorder'
import {chrome} from '@/features/voice/recordings.testing'
import {AppProvider} from './context'
import {screensFacet} from './extensionPoints'
import type {Extensions} from './extensions/running'
import {RoomView} from './RoomView'
import {aroundHref, panelHref, roomHref, screenHref, threadHref, useRoute} from './route'
import {HALF_TO_HALF_MS, passTime, stopClock} from './settled.testing'
import {Shortcuts} from './shortcuts'

// A room and a thread of it, each with its text box and everything beside that, as on the screen. What's sent in one must never go to the other:
// that would put it in front of everybody.

const beside = vi.hoisted(() => ({is: true}))
vi.mock('./beside', () => ({hasRoomBeside: () => beside.is, useRoomBeside: () => beside.is, hasListBeside: () => true}))
/** There's no microphone here. All else of a recorder is as it is. */
vi.mock('@/features/voice/recorder', async original => {
  const real = await original<typeof import('@/features/voice/recorder')>()
  const capture = async (): Promise<Capture> => ({level: () => 0.5, stop: async () => new Blob([chrome]), cancel: () => {}, onEnded: () => {}, onPiece: () => {}})
  return {...real, createRecorder: ((chat, _, microphone) => real.createRecorder(chat, capture, microphone)) satisfies typeof real.createRecorder}
})

const [ROOM, ROOT] = ['!r', '$root']
const message = (id: string, more: Partial<Message> = {}) => ({
  id, eventId: `$${id}`, roomId: ROOM, senderId: '@bea:x', senderName: 'Bea', sentAt: 1, mine: false, kind: 'm.text', body: `about ${id}`, caption: null, content: {}, linked: [],
  status: 'sent', reactions: [], seenBy: [], threadId: null, thread: null, trustIssue: null, replyTo: null, attachment: null, ...more,
}) as unknown as Message
const THERE = {latitude: 37.8, longitude: -122.5, accuracy: 12}

/** What was sent, and where: `thread` or `room`. */
let sent: unknown[][]
let room: ChatApi
/** Which of the two was told that it was read, each time. */
let read: string[]
let reminders: Reminder[]
let version: number
const listeners = new Set<() => void>()
const changed = () => {
  version++
  listeners.forEach(listener => listener())
}
const answering = (replyTo?: Message) => (replyTo ? [`to ${replyTo.eventId}`] : [])
const where = (name: 'room' | 'thread', messages: Message[], more: SomeChat = {}): ChatApi => standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, live: () => true, messages: () => messages, happenings: () => [],
  room: () => ({id: ROOM, name: 'Garden', topic: '', picture: null, personId: null, invited: false, encrypted: true, notify: 'all', unreadInRoom: 0}),
  sendText: async (_: string, {body, replyTo}: {body: string; replyTo?: Message}) => void sent.push([name, body, ...answering(replyTo)]),
  attachments: {
    refusal: async () => null, limit: async () => null, smallerPhotos: async () => null, location: {look: async () => 'none', isKept: async () => false}, preview: () => new Promise<null>(() => {}), blur: () => null, tiny: async () => null,
    send: async (_: string, {file, replyTo}: {file: File; replyTo?: Message}) => void sent.push([name, file.name, ...answering(replyTo)]),
  },
  places: {of: () => null, send: async (_: string, {place}: {place: object}) => void sent.push([name, place])},
  history: {hasOlder: () => false, hasNewer: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadBackTo: async (_: string, eventId: string) => messages.find(one => one.eventId === eventId)!.id,
    find: async (_: string, eventId: string) => ({id: messages.find(one => one.eventId === eventId)!.id, around: more.around?.here ?? null})},
  reading: {position: async () => '$root', firstUnread: async () => null, missed: () => null, markRead: async () => void read.push(name), typing: () => [], setTyping: async () => {}},
  identities: {mayWrite: () => true, others: () => null, doubts: () => [], watch: () => () => {}, isAloneWith: () => false},
  people: {inRoom: async () => [], former: async () => null}, changes: {losesFormatting: () => false}, replies: {canReply: () => true, load: async () => {}},
  outbox: {
    failed: () => [], isHeldUp: () => false, canRetry: ({status}: Message) => status === 'failed', canDrop: ({status}: Message) => status === 'failed',
    retry: async ({id}: Message) => void sent.push([name, `${id} again`]),
  },
  rooms: () => [room.room(ROOM)!], replaced: {before: () => null, by: () => null, tooLate: () => []}, media: () => new Promise<Blob>(() => {}),
  roomSettings: {mentionsEveryone: () => false, mayMentionEveryone: async () => false}, roomExtensions: {open: () => () => {}, list: () => []},
  reminders: {
    list: () => reminders, prepare: async () => {}, canRemind: () => true, version: () => null,
    set: async ({roomId, eventId, body: text}: Message, at: number) => {
      reminders = [...reminders, {id: 'r', roomId, eventId: eventId!, at, senderId: '@bea:x', senderName: 'Bea', text, picture: null, trustIssue: null}]
      changed()
    },
  },
  ...more,
})
const extensions = {subscribe: () => () => {}, version: () => 0, follow: () => () => {}} as unknown as Extensions
const runtime = resolveFacetRuntimeSync([repliesFeature, mediaFeature, placesFeature, remindersFeature, threadsFeature, unsentFeature, voiceFeature])
const Reminders = runtime.read(screensFacet).find(({id}) => id === 'reminders')!.Component
const App = () => {
  const {roomId, around, threadId, panel, argument, screen} = useRoute()
  return roomId !== null ? <RoomView roomId={roomId} around={around} threadId={threadId} panel={panel} argument={argument} /> : screen === 'reminders' ? <Reminders argument={null} /> : null
}

let page: HTMLElement
let root: Root
const go = (href: string) => act(async () => {
  history.pushState(null, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
})
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.animate = vi.fn()
  Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {watchPosition: (found: (at: object) => void) => { found({coords: THERE, timestamp: Date.now()}) }, clearWatch: () => {}}})
  stopClock()
  ;[sent, read, reminders, version, beside.is] = [[], [], [], 0, true]
  const drafts = createDevice().reopen()
  const threads = {in: () => thread, of: async (_: string, eventId: string) => (eventId === '$reply' ? ROOT : null), unread: () => 0, mayBeFewer: () => false, news: () => [], failed: () => false}
  const thread = where('thread', [message('root'), message('reply', {threadId: ROOT}), message('failed', {threadId: ROOT, mine: true, status: 'failed'})], {drafts, threads: {...threads, here: ROOT}})
  const old = where('room', [message('old'), message('photo', {kind: 'm.image', attachment: {filename: 'lake.jpg', mime: 'image/jpeg'} as Message['attachment']})], {drafts, threads: {...threads, here: null}, around: {here: '$old'}})
  room = where('room', [message('root'), message('said')], {drafts, threads: {...threads, here: null}, around: {here: null, in: () => old}})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await go(threadHref(ROOM, ROOT))
  await draw()
})
/** Whether there's room for both beside each other. */
const resize = async (isWide: boolean) => {
  beside.is = isWide
  await draw()
}
const draw = () => act(async () => root.render(<AppProvider chat={room} runtime={runtime} extensions={extensions}><App /><Shortcuts /></AppProvider>))
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

const all = (selector: string, within: ParentNode = page) => [...within.querySelectorAll<HTMLElement>(selector)]
const settle = async () => {
  passTime(HALF_TO_HALF_MS)
  await act(async () => {})
}
/** In the thread, in the room, or in what's open over both. */
const press = async (within: ParentNode, name: string) => {
  await settle()
  const button = all('button, a', within).find(one => (one.getAttribute('aria-label') ?? one.textContent).startsWith(name))
  if (!button) throw new Error(`There’s no “${name}”`)
  await act(async () => button.click())
}
const sheet = (name: string) => page.querySelector(`dialog[aria-label="${name}"][open]`) ?? document.querySelector(`dialog[aria-label="${name}"][open]`)!
const inThread = () => page.querySelector('.thread')!
const inRoom = () => page.querySelector('.conversation')!
const write = async (within: Element, text: string) => {
  const box = within.querySelector<HTMLTextAreaElement>('.composer > textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
}
const send = async (within: Element) => {
  await settle()
  await act(async () => within.querySelector<HTMLElement>('.composer > .primary')!.click())
}
const textIn = (within: Element) => within.querySelector<HTMLTextAreaElement>('.composer > textarea')!.value
const file = (name: string) => new File(['x'], name, {type: 'text/plain'})
const paste = (on: EventTarget, name: string) => act(async () => {
  const [files, event] = [[file(name)], new Event('paste', {bubbles: true, cancelable: true})]
  on.dispatchEvent(Object.defineProperty(event, 'clipboardData', {value: {types: ['Files'], files, items: []}}))
})

/** Opens the menu of a message. */
const menuOf = async (within: Element, eventId: string) => {
  await press(all('.message', within).find(one => one.dataset.event === eventId)!, 'Message options')
  return sheet('Message options') as HTMLDialogElement
}
const answer = async (within: Element, eventId: string) => press(await menuOf(within, eventId), 'Reply')
/** Everything that can be sent at a text box. */
const sendAll = async (within: () => Element, to: 'room' | 'thread', answered: string) => {
  await write(within(), 'a text')
  await send(within())
  await answer(within(), answered)
  await write(within(), 'an answer')
  await send(within())
  await answer(within(), answered)
  await press(within(), 'Photos, files and more')
  const input = within().querySelector<HTMLInputElement>('input[type=file]:not([accept])')!
  Object.defineProperty(input, 'files', {configurable: true, value: [file('picked.txt')]})
  await act(async () => void input.dispatchEvent(new Event('change')))
  await press(sheet('Send files'), 'Send')
  await paste(within().querySelector('textarea')!, 'pasted.txt')
  await press(sheet('Send files'), 'Send')
  await press(within(), 'Photos, files and more')
  await press(sheet('Send'), 'Your location')
  await press(sheet('Send your location'), 'Send location')
  await answer(within(), answered)
  await press(within(), 'Record a voice message')
  await vi.waitFor(() => act(async () => expect(within().querySelector('[role=timer]')).not.toBeNull()))
  await press(within(), 'Send voice message')
  await vi.waitFor(() => act(async () => expect(within().querySelector('.recorder')).toBeNull()))
  expect(sent.splice(0)).toEqual([
    [to, 'a text'], [to, 'an answer', `to ${answered}`], [to, 'picked.txt', `to ${answered}`], [to, 'pasted.txt'], [to, THERE], [to, 'Voice message.ogg', `to ${answered}`],
  ])
}

it('all that’s sent goes out where that was done, with a thread beside its room', async () => {
  await write(inRoom(), 'for all')
  await write(inThread(), 'for few')
  await send(inThread())
  await send(inRoom())
  expect(sent.splice(0)).toEqual([['thread', 'for few'], ['room', 'for all']])
  await sendAll(inThread, 'thread', '$reply')
  await sendAll(inRoom, 'room', '$said')
  await paste(document, 'outside both.txt')
  await press(sheet('Send files'), 'Send')
  expect(sent).toEqual([['thread', 'outside both.txt']])
})

it('so does all from a thread that covers its room, which has no text box then, and keeps what was written there', async () => {
  await write(inRoom(), 'half a thought for all')
  await resize(false)
  expect(inRoom().querySelector('textarea')).toBeNull()
  await sendAll(inThread, 'thread', '$reply')
  await write(inThread(), 'half a thought for few')
  await go(roomHref(ROOM))
  expect([page.querySelector('.thread'), textIn(inRoom())]).toEqual([null, 'half a thought for all'])
  await sendAll(inRoom, 'room', '$said')
  await go(threadHref(ROOM, ROOT))
  expect(textIn(inThread())).toBe('half a thought for few')
})

it('an answer to an old message goes out from the text box of its room, and has nothing of a thread', async () => {
  await go(aroundHref(roomHref(ROOM), '$old'))
  await write(inRoom(), 'half a')
  await answer(inRoom(), '$old')
  expect([page.querySelector('.composer .mode')?.textContent, textIn(inRoom())]).toEqual([expect.stringContaining('about old'), 'half a'])
  await send(inRoom())
  expect(sent).toEqual([['room', 'half a', 'to $old']])
})

it.each([['remind', '$old', 'In an hour'], ['photo', '$photo', 'Loading…'], ['forward', '$photo', 'Garden']])('what opens over an old message has it, though it isn’t among the newest: %s', async (panel, eventId, words) => {
  await resize(false)
  await go(aroundHref(panelHref(ROOM, panel, eventId), '$old'))
  expect(page.querySelector(`.panel[data-panel=${panel}]`)!.textContent).toContain(words)
})

it('something in a thread that wasn’t sent says so, and can be tried again from there', async () => {
  const failed = all('.message', inThread()).find(one => one.dataset.status === 'failed')!
  await press(failed, 'Not sent')
  await press(sheet('Message options'), 'Try again')
  expect(sent).toEqual([['thread', 'failed again']])
})

it('a thread has no threads of its own, and what’s read in it counts there', async () => {
  const offersThread = async (within: Element, eventId: string) => {
    const menu = await menuOf(within, eventId)
    const isOffered = all('button', menu).some(({textContent}) => textContent.startsWith('Reply in a thread'))
    await act(async () => menu.close())
    return isOffered
  }
  await resize(false)
  expect(read).toContain('thread')
  expect(await offersThread(inThread(), '$reply')).toBe(false)
  await go(roomHref(ROOM))
  expect(await offersThread(inRoom(), '$said')).toBe(true)
})

it('a reminder about a reply is set in its thread, and leads back into it, from the reply and from the list of reminders', async () => {
  await resize(false)
  await press(await menuOf(inThread(), '$reply'), 'Remind me')
  expect(location.hash).toBe(panelHref(ROOM, 'remind', '$reply', ROOT))
  await vi.waitFor(() => act(async () => expect(all('.panel[data-panel=remind]')).toHaveLength(1)))
  await press(page.querySelector('.panel[data-panel=remind]')!, 'In an hour')
  expect(reminders).toMatchObject([{eventId: '$reply', text: 'about reply'}])
  await go(threadHref(ROOM, ROOT))
  expect(all('a', inThread()).find(({textContent}) => textContent.startsWith('⏰'))!.getAttribute('href')).toBe(panelHref(ROOM, 'remind', '$reply', ROOT))
  await go(screenHref('reminders'))
  const entries = history.length
  await go(all('a').find(({textContent}) => textContent.includes('about reply'))!.getAttribute('href')!)
  await vi.waitFor(() => act(async () => expect(location.hash).toBe(threadHref(ROOM, ROOT))))
  expect(history.length, 'in place of the link, or going back would only lead here again').toBe(entries + 1)
  expect(all('.message', inThread()).map(({dataset}) => dataset.event)).toContain('$reply')
})

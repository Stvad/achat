import {readFileSync} from 'node:fs'
import {useState} from 'react'
import {flushSync} from 'react-dom'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {repliesFeature} from '@/features/replies'
import {threadsFeature} from '@/features/threads'
import type {ComposerMode} from './composers'
import {AppProvider, composersOf} from './context'
import type {Extensions} from './extensions/running'
import {RoomView} from './RoomView'
import {roomHref, roomListHref, threadHref, useRoute} from './route'
import {followNotificationTaps} from './taps'

// From a tap on a notification to the screen that opens: the whole of public/sw.js shows what a push brings and hears the tap, and the page that it opens or
// talks to has achat's own code for that, with its room, thread and text boxes. Only the browser between them is made up. How a browser can fail at it is
// in scripts/notification-tap.test.mjs, and real focus and real windows are in scripts/browser/notification-reply.scenario.mjs.

const beside = vi.hoisted(() => ({is: true}))
vi.mock('./beside', () => ({hasRoomBeside: () => beside.is, useRoomBeside: () => beside.is, hasListBeside: () => true}))

const [LAKE, WORK, ROOT] = ['!lake:x', '!work:x', '$root']
const NAMES: Record<string, string> = {[LAKE]: 'Lake house', [WORK]: 'Work'}
const message = (roomId: string, id: string, threadId: string | null = null) => ({
  id, eventId: `$${id}`, roomId, senderId: '@bea:x', senderName: 'Bea', sentAt: 1, mine: false, kind: 'm.text', body: `about ${id}`, caption: null, content: {}, linked: [],
  status: 'sent', reactions: [], seenBy: [], threadId, thread: null, trustIssue: null, replyTo: null, attachment: null,
}) as unknown as Message

/** What was sent, and where. */
let sent: string[][]
/** Whether achat can find out in which thread a message is. */
let knowsThreads: boolean
/** Whether the person may write there, or is asked first whether it's still who they think. */
let mayWrite: boolean
/** The messages that achat went to, and where. */
let wentTo: string[][]
/** Whether achat knows its rooms yet, which takes a while after it was started. */
let hasLoaded: boolean
let drafts: ChatApi['drafts']
/** Has a message come to that room or thread. */
const comes: Record<string, (id: string) => void> = {}
const conversation = (roomId: string, threadId: string | null, ids: string[]) => {
  let messages = ids.map(id => message(roomId, id, threadId !== null && `$${id}` !== threadId ? threadId : null))
  comes[threadId ?? roomId] = id => {
    messages = [...messages, message(roomId, id, threadId)]
    change()
  }
  const chat: ChatApi = standIn({
    version: () => Number(hasLoaded) + messages.length, live: () => true, messages: () => messages, happenings: () => [], drafts,
    room: id => (!hasLoaded ? null : {id, name: NAMES[id]!, topic: '', picture: null, personId: null, invited: false, encrypted: true, notify: 'all', unreadInRoom: 0}),
    rooms: () => [chat.room(roomId)!],
    sendText: async (to, {body, replyTo}) => void sent.push([NAMES[to]!, ...(threadId ? ['thread'] : []), body, ...(replyTo ? [`to ${replyTo.eventId}`] : [])]),
    attachments: {refusal: async () => null, limit: async () => null, smallerPhotos: async () => null, preview: () => new Promise<null>(() => {}), blur: () => null, tiny: async () => null},
    places: {of: () => null},
    history: {hasOlder: () => false, hasNewer: () => false, isBehind: () => false, isCutOff: () => false, isHeldUp: () => false, loadBackTo: async () => messages[0]!.id, find: async (_, eventId) => {
      wentTo.push([...threadId ? ['thread'] : [], eventId])
      return {id: messages.find(one => one.eventId === eventId)!.id, around: null}
    }},
    reading: {position: async () => '$root', firstUnread: async () => null, missed: () => null, markRead: async () => {}, typing: () => [], setTyping: async () => {}},
    identities: {mayWrite: () => mayWrite, others: () => null, doubts: () => [], watch: () => () => {}, isAloneWith: () => false},
    people: {inRoom: async () => [], former: async () => null}, changes: {losesFormatting: () => false}, replies: {canReply: ({eventId}) => eventId !== '$deleted', load: async () => {}},
    outbox: {failed: () => [], isHeldUp: () => false}, replaced: {before: () => null, by: () => null, tooLate: () => []},
    roomSettings: {mentionsEveryone: () => false, mayMentionEveryone: async () => false}, roomExtensions: {open: () => () => {}, list: () => []},
    threads: {here: threadId, in: () => ROOM_CHATS.thread!, of: async (_, eventId) => (!knowsThreads ? undefined : eventId === '$reply' ? ROOT : null), unread: () => 0, mayBeFewer: () => false, news: () => [], failed: () => false},
    around: {here: null},
  })
  return chat
}
const ROOM_CHATS: Partial<Record<'lake' | 'work' | 'thread', ChatApi>> = {}
const extensions = {subscribe: () => () => {}, version: () => 0, follow: () => () => {}} as unknown as Extensions
/** Has achat drawn anew. */
let change = () => {}
const runtime = resolveFacetRuntimeSync([threadsFeature, repliesFeature])
const App = () => {
  const {roomId, around, threadId, panel, argument} = useRoute()
  const [changes, setChanges] = useState(0)
  change = () => setChanges(changes + 1)
  if (roomId === null) return <p>All rooms</p>
  return <AppProvider chat={roomId === LAKE ? ROOM_CHATS.lake! : ROOM_CHATS.work!} runtime={runtime} extensions={extensions}>
    <RoomView key={roomId} roomId={roomId} around={around} threadId={threadId} panel={panel} argument={argument} />
  </AppProvider>
}

let page: HTMLElement
let root: Root | null
/** achat's window: null while it's closed. `comesUp` is false for one that the browser doesn't bring to the front, and one that `isDeaf` misses where a tap leads. */
let window_: {visibilityState: DocumentVisibilityState; comesUp: boolean; isDeaf: boolean} | null
/** What the page that's open hears. */
let hears: EventTarget
const openAchat = (href: string) => {
  history.pushState(null, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
  window_ = {visibilityState: 'visible', comesUp: true, isDeaf: false}
  hears = new EventTarget()
  followNotificationTaps() // as src/main.tsx does for each page: it notes with which address that began
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
  flushSync(() => root!.render(<App />))
}
const closeAchat = () => {
  root?.unmount()
  page?.remove()
  ;[root, window_] = [null, null]
}

interface Shown {tag: string; title: string; body: string; data: object; navigate?: string; actions?: {action: string}[]; close(): void}
/** What's on the screen of the device, by tag. */
let shown: Map<string, Shown>
let kept: Record<string, unknown>
type Heard = (event: object) => void
let hearing: Record<string, Heard>
/** What achat's page has said about a tap. */
let said: unknown[]
class Channel {
  port1: {onmessage?: (event: {data: unknown}) => void} = {}
  port2 = {postMessage: (data: unknown) => {
    said.push(data)
    queueMicrotask(() => this.port1.onmessage?.({data}))
  }}
}
/** As the browser does it anew for each event, if it has ended the service worker meanwhile. */
const startServiceWorker = () => {
  hearing = {}
  const client = {
    id: 'one', url: 'https://achat.example/', frameType: 'top-level', focused: false, get visibilityState() { return window_!.visibilityState },
    postMessage: (data: {openRoom?: string}, ports: unknown[] = []) => {
      if (data.openRoom && window_!.isDeaf) return
      setTimeout(() => void hears.dispatchEvent(Object.assign(new Event('message'), {data, ports})))
    },
    focus: async () => { if (window_!.comesUp) window_!.visibilityState = 'visible' },
  }
  const self = {
    addEventListener: (type: string, listener: Heard) => { hearing[type] = listener }, location: {origin: 'https://achat.example'},
    navigator: {userAgent: 'Browser/1', setAppBadge: async () => {}, locks: {query: async () => ({held: window_ ? [{name: 'achat-tells-if-seen'}] : []})}},
    Notification: class { get renotify() { return false } },
    clients: {matchAll: async () => (window_ ? [client] : []), openWindow: async (address: string) => openAchat(address.slice(1))},
    registration: {
      showNotification: async (title: string, options: Omit<Shown, 'title' | 'close'>) => {
        const one = {...options, title, close: () => { if (shown.get(one.tag) === one) shown.delete(one.tag) }}
        shown.set(one.tag, one)
      },
      getNotifications: async ({tag}: {tag?: string} = {}) => [...shown.values()].filter(one => tag === undefined || one.tag === tag),
    },
  }
  const cache = {match: async (path: string) => (path in kept ? Response.json(kept[path]) : undefined), put: async (path: string, answer: Response) => { kept[path] = await answer.json() }}
  /** It looks again every 100 ms whether achat came up. All else takes as long as it does. */
  const sooner = (act: () => void, ms: number, ...given: []) => setTimeout(act, ms === 100 ? 5 : ms, ...given)
  const load = (path: string): unknown => new Function('self', 'indexedDB', 'caches', 'MessageChannel', 'setTimeout', 'importScripts', readFileSync(`public${path}`, 'utf8'))(
    self, {databases: async () => []}, {has: async () => true, open: async () => cache}, Channel, sooner, (...paths: string[]) => paths.forEach(load))
  load('/sw.js')
}
const happen = async (type: string, event: object) => {
  const all: Promise<unknown>[] = []
  hearing[type]!({...event, waitUntil: (work: Promise<unknown>) => void all.push(work)})
  await Promise.all(all)
}
/** What our gateway makes of a message (worker/matrixPush.ts). Without `threadId` it doesn't say where that is. Gives the notification. */
const push = async (roomId: string, id: string, where: {threadId?: string | null} = {}) => {
  await happen('push', {data: {json: () => ({type: 'message', roomId, eventId: `$${id}`, unread: 1, sender: {id: '@bea:x', name: 'Bea'}, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: `about ${id}`}}, ...where})}})
  const one = [...shown.values()].at(-1)!
  expect(one.body).toContain(`about ${id}`)
  return one
}
const remind = async (id: string) => {
  await happen('push', {data: {json: () => ({type: 'reminder', id})}})
  return [...shown.values()].at(-1)!
}
/** Only what the notification has can be tapped. */
const tap = async (notification: Shown, button?: 'Reply') => {
  const action = button ? notification.actions![0]!.action : ''
  startServiceWorker() // the browser had ended it, as it does soon
  await happen('notificationclick', {notification, action})
}

/** Where somebody is now: the rooms and threads with a text box, what's to be read there, and which box has the cursor. */
const at = () => {
  const one = (selector: string) => page.querySelector(selector)
  const name = one('.room')?.getAttribute('data-room')
  const box = document.activeElement?.closest('.thread, .conversation')
  return {
    room: name ? NAMES[name] : null,
    thread: [...one('.thread')?.querySelectorAll('.message .text') ?? []].map(({textContent}) => textContent),
    cursor: !document.activeElement?.matches('textarea') ? null : box?.matches('.thread') ? 'thread' : 'room',
  }
}
const IN_LAKE = {room: 'Lake house', thread: []}
const IN_THREAD = {room: 'Lake house', thread: ['about root', 'about reply']}
const arrives = async (where: ReturnType<typeof at>) => {
  await vi.waitFor(() => expect(at()).toEqual(where), 5000)
  expect(document.querySelector('[data-room]')!.getAttribute('data-thread'), 'the address, for what’s opened next').toBe(where.thread.length ? ROOT : null)
}
const boxIn = (selector: '.thread' | '.conversation') => page.querySelector<HTMLTextAreaElement>(`${selector} .composer > textarea`)!
/** As on a keyboard: it goes to whatever has the cursor. */
const type = (text: string, box = document.activeElement as HTMLTextAreaElement) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
  box.dispatchEvent(new Event('input', {bubbles: true}))
}
const typeAndSend = async () => {
  await vi.waitFor(() => expect(document.activeElement!.closest('.composer')!.querySelector('.mode')?.textContent).toContain('Replying to Bea'), 5000)
  const [box, count] = [document.activeElement!, sent.length]
  type('I do')
  await vi.waitFor(() => {
    box.closest('.composer')!.querySelector<HTMLElement>('.primary')!.click()
    expect(sent).toHaveLength(count + 1)
  })
}
const isGone = () => vi.waitFor(() => expect([...shown.keys()]).toEqual([]), 5000)

beforeAll(() => {
  vi.stubGlobal('navigator', Object.create(navigator, {serviceWorker: {get: () => hears}, locks: {value: {request: () => new Promise(() => {})}}}))
})
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => window_?.visibilityState ?? 'hidden')
  Element.prototype.animate = vi.fn()
  ;[mayWrite, sent, wentTo, said, knowsThreads, hasLoaded, beside.is, root, window_, shown] = [true, [], [], [], true, true, true, null, null, new Map()]
  drafts = createDevice().reopen()
  kept = {
    '/rooms': {[LAKE]: {name: 'Lake house', encrypted: false}, [WORK]: {name: 'Work', encrypted: false}}, '/me': {id: '@me:x'}, '/show': {show: 'message'},
    '/reminders': {one: {roomName: 'Lake house', roomId: LAKE, eventId: '$said'}}, '/reminded': {one: {who: 'Bea', text: 'about said'}},
  }
  Object.assign(ROOM_CHATS, {lake: conversation(LAKE, null, ['root', 'said']), work: conversation(WORK, null, ['done']), thread: conversation(LAKE, ROOT, ['root', 'reply'])})
  startServiceWorker()
})
afterEach(() => {
  closeAchat()
  vi.restoreAllMocks()
})

/** How achat is when the tap comes. */
const STATES: [string, () => void][] = [
  ['while achat is closed', () => {}],
  ['while achat is closed, and its rooms take a while', () => {
    hasLoaded = false
    setTimeout(() => {
      hasLoaded = true
      change()
    }, 50)
  }],
  ['with achat in the background, at the list', () => { openAchat(roomListHref); window_!.visibilityState = 'hidden' }],
  ['with achat in the background, in another chat', () => { openAchat(roomHref(WORK)); window_!.visibilityState = 'hidden' }],
  ['with another chat on the screen', () => openAchat(roomHref(WORK))],
  ['with the room on the screen', () => openAchat(roomHref(LAKE))],
  ['with the thread on the screen', () => openAchat(threadHref(LAKE, ROOT))],
  ['with the cursor in the room beside the thread', () => { openAchat(threadHref(LAKE, ROOT)); if (beside.is) boxIn('.conversation').focus() }],
  ...[roomHref(WORK), roomHref(LAKE), threadHref(LAKE, ROOT)].map((href): [string, () => void] => [`with the page not hearing where it leads, at ${href}`, () => { openAchat(href); window_!.isDeaf = true }]),
]
describe.each([['beside its room', true], ['over its room', false]])('a tap leads to the chat, and “Reply” to its text box, with a thread %s', (_, isBeside) => {
  it.each(STATES)('%s', async (_, be) => {
    /** One notification comes while achat is closed, and is tapped. */
    const tapOn = async (push: () => Promise<Shown>, button?: 'Reply') => {
      closeAchat()
      const notification = await push()
      beside.is = isBeside
      be()
      await tap(notification, button)
    }
    const inRoom = () => push(LAKE, 'said', {threadId: null})
    const inThread = () => push(LAKE, 'reply', {threadId: ROOT})
    await tapOn(inRoom)
    await arrives({...IN_LAKE, cursor: null})
    await isGone()
    await tapOn(inRoom, 'Reply')
    await arrives({...IN_LAKE, cursor: 'room'})
    await typeAndSend()
    await tapOn(inThread)
    await arrives({...IN_THREAD, cursor: isBeside ? 'thread' : null}) // on a computer, where no keyboard comes up
    await isGone()
    await tapOn(() => push(LAKE, 'reply'))
    await arrives({...IN_THREAD, cursor: isBeside ? 'thread' : null})
    await isGone()
    await tapOn(inThread, 'Reply')
    await arrives({...IN_THREAD, cursor: 'thread'})
    await typeAndSend()
    // A push that doesn't say where the message is: achat looks.
    await tapOn(() => push(LAKE, 'reply'), 'Reply')
    await arrives({...IN_THREAD, cursor: 'thread'})
    await typeAndSend()
    await isGone()
    expect(sent).toEqual([['Lake house', 'I do', 'to $said'], ['Lake house', 'thread', 'I do', 'to $reply'], ['Lake house', 'thread', 'I do', 'to $reply']])
  })
})

const remembered = () => ({...kept['/show'] as object})
/** On an iPhone or iPad: the system opens the address that the notification has, in the window that’s there if there is one. */
const tapOnPhone = ({navigate}: Shown) => {
  const {origin, pathname, hash} = new URL(navigate!)
  expect([origin, pathname]).toEqual(['https://achat.example', '/'])
  if (!window_) return openAchat(hash)
  location.hash = hash
}
it.each(STATES.slice(0, -3))('on an iPhone or iPad the address of each leads there as well, %s', async (_, be) => {
  kept['/show'] = {...remembered(), opensAddress: true}
  beside.is = false
  for (const [push_, where] of [
    [() => push(LAKE, 'said', {threadId: null}), IN_LAKE], [() => push(LAKE, 'reply', {threadId: ROOT}), IN_THREAD], [() => push(LAKE, 'reply'), IN_THREAD], [() => remind('one'), IN_LAKE],
  ] as const) {
    closeAchat()
    const notification = await push_()
    be()
    tapOnPhone(notification)
    await arrives({...where, cursor: null})
  }
  await vi.waitFor(() => expect(wentTo.at(-1), 'the reminder leads to its message').toEqual(['$said']))
})

it('a reminder leads to its message in every state', async () => {
  for (const [, be] of STATES) {
    closeAchat()
    const notification = await remind('one')
    expect([notification.title, notification.body]).toEqual(['Reminder: Lake house', 'Bea: about said'])
    wentTo = []
    be()
    await tap(notification)
    await vi.waitFor(() => expect(wentTo).toEqual([['$said']]), 5000)
    await arrives({...IN_LAKE, cursor: null})
    await isGone()
  }
})

/** What the line above a text box says, without its button. */
const lineIn = (selector: '.thread' | '.conversation') => page.querySelector(`${selector} .composer .mode > span`)?.textContent ?? null
const waiting = (selector: '.thread' | '.conversation') => page.querySelector(`${selector} .answers-later`)
const click = (button: Element | null | undefined) => flushSync(() => (button as HTMLElement).click())
const ROOM_BOX = () => [boxIn('.conversation').value, lineIn('.conversation')]
const begin = (chat: 'lake' | 'thread', mode: 'edit' | 'reply', eventId: string) => {
  const about = {...message(LAKE, eventId.slice(1)), mine: mode === 'edit'}
  const composers = chat === 'lake' ? composersOf(ROOM_CHATS.lake!) : composersOf(ROOM_CHATS.lake!).in(ROOT)
  flushSync(() => composers.start(LAKE, {id: mode, message: about, label: mode, ...(mode === 'edit' ? {text: 'an old message'} : {replyTo: about})} satisfies ComposerMode))
}

describe('“Reply” while the text box is in the middle of something else', () => {
  /** Notifications come while nobody is at achat, which is opened then. */
  const openAfter = async (href: string, id: string, threadId: string | null = null) => {
    const notification = await push(LAKE, id, {threadId})
    openAchat(href)
    return () => tap(notification, 'Reply')
  }
  it.each([['a new message', null], ['an answer to another message', '$root']])('takes %s along as the answer', async (_, before) => {
    const reply = await openAfter(roomHref(LAKE), 'said')
    if (before) begin('lake', 'reply', before)
    type('half a thought', boxIn('.conversation'))
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    expect(ROOM_BOX()).toEqual(['half a thought', 'Replying to Beaabout said'])
    click(page.querySelector('.conversation .composer .primary'))
    expect(sent).toEqual([['Lake house', 'half a thought', 'to $said']])
  })

  it.each([['in the room', 'lake', '.conversation', 'said', null], ['in the thread', 'thread', '.thread', 'reply', ROOT]] as const)('sets a begun change aside until the answer is sent, %s', async (_, chat, where, id, threadId) => {
    const reply = await openAfter(threadHref(LAKE, ROOT), id, threadId)
    begin(chat, 'edit', '$old')
    type('new words', boxIn(where))
    await reply()
    await vi.waitFor(() => expect([boxIn(where).value, lineIn(where)]).toEqual(['', `Replying to Beaabout ${id}`]), 5000)
    await typeAndSend()
    expect(sent.at(-1)!.slice(-2)).toEqual(['I do', `to $${id}`])
    expect([boxIn(where).value, lineIn(where)], 'the change comes back').toEqual(['new words', 'edit'])
  })

  it('gives the cursor at once if the message isn’t here yet, and what’s typed answers it once it is', async () => {
    const reply = await openAfter(roomHref(LAKE), 'late')
    begin('lake', 'edit', '$old')
    type('new words', boxIn('.conversation'))
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    expect(ROOM_BOX(), 'not the old message').toEqual(['', null])
    type('on my way')
    flushSync(() => comes[LAKE]!('late'))
    await vi.waitFor(() => expect(ROOM_BOX()).toEqual(['on my way', 'Replying to Beaabout late']))
  })

  it('changes no old message and answers no other one if it never comes', async () => {
    const reply = await openAfter(roomHref(LAKE), 'never')
    begin('lake', 'edit', '$old')
    type('new words', boxIn('.conversation'))
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    type('I do')
    click(page.querySelector('.conversation .composer .primary'))
    expect(sent).toEqual([['Lake house', 'I do']])
    expect(ROOM_BOX()).toEqual(['new words', 'edit'])
  })

  it('says after a while that it isn’t here, and brings back what was begun for whoever cancels or leaves', async () => {
    const reply = await openAfter(roomHref(LAKE), 'never')
    begin('lake', 'edit', '$old')
    type('new words', boxIn('.conversation'))
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    await vi.waitFor(() => expect(waiting('.conversation')?.textContent).toBe('The message you’re answering isn’t here yetCancel'), 5000)
    type('a thought')
    await vi.waitFor(() => { // a tap that was for what had been there does nothing
      click(waiting('.conversation')?.querySelector('button') ?? page)
      expect([...ROOM_BOX(), waiting('.conversation')]).toEqual(['new words', 'edit', null])
    })
    await reply()
    await vi.waitFor(() => expect(ROOM_BOX()).toEqual(['a thought', null]), 5000)
    flushSync(() => { location.hash = roomHref(WORK) })
    await vi.waitFor(() => expect(at().room).toBe('Work'))
    expect(composersOf(ROOM_CHATS.lake!).read(LAKE)).toMatchObject({text: 'new words', mode: {id: 'edit'}, answers: null})
  })

  it('answers none that can’t be answered', async () => {
    const reply = await openAfter(roomHref(LAKE), 'deleted')
    flushSync(() => comes[LAKE]!('deleted'))
    await reply()
    await vi.waitFor(() => expect(waiting('.conversation')).not.toBeNull(), 5000)
    expect([lineIn('.conversation'), waiting('.conversation')!.textContent]).toEqual([null, 'That message can’t be answeredCancel'])
  })

  const waitWithChange = async () => {
    const reply = await openAfter(roomHref(LAKE), 'never')
    begin('lake', 'edit', '$old')
    type('new words', boxIn('.conversation'))
    await reply()
    await vi.waitFor(() => expect(waiting('.conversation')).not.toBeNull(), 5000)
  }
  const cancelTwice = async () => {
    const at = (button: Element | null) => void button?.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1, clientX: 300, clientY: 500}))
    await vi.waitFor(() => {
      flushSync(() => at(waiting('.conversation')?.querySelector('button') ?? null))
      expect(lineIn('.conversation')).toBe('edit')
    })
    flushSync(() => at(page.querySelector('.conversation .composer .mode button')))
  }
  it('throws nothing away with a second tap on “Cancel”', async () => {
    await waitWithChange()
    await cancelTwice()
    expect(ROOM_BOX()).toEqual(['new words', 'edit'])
  })

  it('doesn’t wait any more after Escape', async () => {
    await waitWithChange()
    flushSync(() => boxIn('.conversation').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})))
    expect(ROOM_BOX()).toEqual(['new words', 'edit'])
  })

  it.each([
    ['nobody may write there just then', () => { mayWrite = false }, () => { mayWrite = true }],
    ['its rooms aren’t there yet', () => { hasLoaded = false }, () => { hasLoaded = true }],
  ])('doesn’t wait for whoever has left, also if %s', async (_, before, after) => {
    const reply = await openAfter(roomHref(WORK), 'said')
    before()
    flushSync(change)
    void reply()
    const composers = composersOf(ROOM_CHATS.lake!)
    await vi.waitFor(() => expect(composers.read(LAKE).answers).toBe('$said'), 5000)
    flushSync(() => { location.hash = roomHref(WORK) })
    await vi.waitFor(() => expect(composers.read(LAKE).answers).toBeNull())
    after()
    flushSync(() => { location.hash = roomHref(LAKE) })
    await vi.waitFor(() => expect(at().room).toBe('Lake house'))
    expect(lineIn('.conversation')).toBeNull()
  })

  it('goes at once to where the notification says the message is, without asking', async () => {
    knowsThreads = false
    const reply = await openAfter(roomHref(WORK), 'said')
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    await vi.waitFor(() => expect(lineIn('.conversation')).toBe('Replying to Beaabout said'))
  })

  it('takes the cursor from nobody once the message comes', async () => {
    const reply = await openAfter(roomHref(LAKE), 'late')
    await reply()
    await arrives({...IN_LAKE, cursor: 'room'})
    const elsewhere = page.appendChild(document.createElement('input'))
    elsewhere.focus()
    flushSync(() => comes[LAKE]!('late'))
    await vi.waitFor(() => expect(lineIn('.conversation')).toBe('Replying to Beaabout late'))
    expect(document.activeElement).toBe(elsewhere)
  })
})

it('what was half written stays where it was, and doesn’t get where “Reply” leads', async () => {
  const [inRoom, inThread] = [await push(LAKE, 'said', {threadId: null}), await push(LAKE, 'reply', {threadId: ROOT})]
  openAchat(threadHref(LAKE, ROOT))
  type('for all', boxIn('.conversation'))
  type('for few', boxIn('.thread'))
  await tap(inRoom, 'Reply')
  await arrives({...IN_LAKE, cursor: 'room'})
  expect(boxIn('.conversation').value).toBe('for all')
  await tap(inThread, 'Reply')
  await arrives({...IN_THREAD, cursor: 'thread'})
  expect([boxIn('.conversation').value, boxIn('.thread').value]).toEqual(['for all', 'for few'])
})

it('where achat can’t find out whether the message is in a thread, nobody writes to the whole room by mistake', async () => {
  knowsThreads = false
  const notification = await push(LAKE, 'reply')
  await tap(notification, 'Reply')
  await arrives({...IN_LAKE, cursor: null})
})

it('stays until achat shows the chat, not only until it has opened', async () => {
  const notification = await push(LAKE, 'said', {threadId: null})
  hasLoaded = false
  const tapped = tap(notification)
  await vi.waitFor(() => expect((kept['/taps'] as {pages: object[]}[] | undefined)?.length).toBe(1))
  await vi.waitFor(() => expect(page.textContent).toContain('hasn’t loaded yet'))
  await vi.waitFor(() => expect(said).toContain('onWay'))
  await new Promise(resolve => setTimeout(resolve, 50)) // eslint-disable-line tests/no-waiting -- it goes within a few milliseconds of what the page says, and nothing says that it stays
  expect([...shown.values()]).toEqual([notification])
  hasLoaded = true
  change()
  await tapped
  await arrives({...IN_LAKE, cursor: null})
  await isGone()
})

it('takes down the one that was tapped, and no other', async () => {
  const [inRoom] = [await push(LAKE, 'said', {threadId: null}), await push(LAKE, 'reply', {threadId: ROOT}), await push(WORK, 'done', {threadId: null})]
  await tap(inRoom!)
  await arrives({...IN_LAKE, cursor: null})
  await vi.waitFor(() => expect([...shown.values()].map(({title}) => title)).toEqual(['Thread in Lake house', 'Work']), 5000)
})

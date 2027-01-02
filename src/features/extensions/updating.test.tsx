// One press that updates an extension in all places: the person's own, and the chats that have it.
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {roomHref, screenHref, useRoute} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {Following, Message, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'
import {lookHref} from './Look'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const screens = runtime.read(screensFacet)
const Page = () => {
  const {screen, argument} = useRoute()
  const found = screens.find(({id}) => id === screen)
  return found ? <found.Component key={argument} argument={argument} /> : null
}
const code = (words: string, name = 'Seeds') => `/** @name ${name} */\nexport default () => ['${words}']\n// End\n`
const [OLD, NEW, TOMS] = [code('old'), code('new'), code('by Tom')]
const [GARDEN, POND, BALCONY, STREET, WORKSHOP] = ['!garden:x', '!pond:x', '!balcony:x', '!street:x', '!workshop:x']
const NAMES: Record<string, string> = {[GARDEN]: 'Garden club', [POND]: 'Pond', [BALCONY]: 'Balcony', [STREET]: 'Street party', [WORKSHOP]: 'Workshop'}

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
/** What each chat has, and the code in each message. */
let has: Map<string, readonly RoomExtension[]>
let messages: Map<string, {source: string; by: string}>
let closed: readonly string[]
let unreachable: readonly string[]
/** What a chat waits for before it answers. */
let answering: Promise<void>
let message: Message
let seeds: Awaited<ReturnType<typeof pictureOf>>[]
let nth: number
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const until = (isSo: () => void | Promise<void>) => vi.waitFor(async () => {
  await settle()
  await isSo()
})
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = async (name: string) => {
  await until(() => expect(button(name)?.disabled, name).toBe(false))
  passTime(SECOND_TAP_MS) // only now: whatever has just appeared takes no press for a moment
  await act(async () => button(name)!.click())
  await settle()
}
const tick = async (name: string) => {
  passTime(SECOND_TAP_MS)
  await act(async () => [...page.querySelectorAll('.chats-too label')].find(({textContent}) => textContent.startsWith(name))!.querySelector('input')!.click())
}
const send = (roomId: string, source: string, by = '@me:x', id = 'seeds') => {
  const sent = {id, eventId: `$${++nth}`, addedBy: by}
  messages.set(sent.eventId, {source, by})
  has.set(roomId, [...(has.get(roomId) ?? []).filter(each => each.id !== id), sent])
  return sent
}
const need = (roomId: string) => { if (unreachable.includes(roomId)) throw new Error('You’re offline.') }
const put = vi.fn(async (roomId: string, {source}: {source: string}, id: string | undefined, _seen: unknown, following: Following) => {
  need(roomId)
  following.signal?.throwIfAborted()
  following.onOut?.()
  return {...send(roomId, source, '@me:x', id), version: `v$${nth}`}
})
const about = async (roomId: string, {eventId}: RoomExtension) => {
  need(roomId)
  const {source, by} = messages.get(eventId)!
  return {source, name: readClaims(source).name, hash: await hashOf(source), size: source.length, version: `v${eventId}`, writtenBy: by === '@me:x' ? 'Me' : 'Tom', writer: {id: by, mine: by === '@me:x'}, encrypted: true, after: null, afterId: null, trustIssue: null}
}
const current = async (roomId: string) => {
  await answering
  need(roomId)
  return has.get(roomId) ?? []
}
const copy = vi.fn(async (pictures: readonly object[]) => pictures)
const makeChat = () => standIn({
  rooms: () => Object.entries(NAMES).map(([id, name]) => ({id, name, encrypted: true, invited: false, lastActivity: 1})), room: (id: string) => (NAMES[id] ? {id, name: NAMES[id], encrypted: true} : null),
  oneMessage: async () => message, ownExtensions: {list: () => null}, drafts: createDevice().reopen(),
  identities: {of: () => ({trust: 'verified', unconfirmed: []}), look: async () => ({trust: 'verified', unconfirmed: []})},
  extensionPictures: {in: async () => seeds, copy},
  roomExtensions: {put, current, ask: current, look: about, load: about, isLost: async () => false, list: (roomId: string) => has.get(roomId) ?? [], mayChange: async (roomId: string) => !closed.includes(roomId)},
} as never)
const FROM = {id: '@claude:x', name: 'Claude', isChanged: false, isSure: true, sentAt: 1}
/** The chat has it, and it's on for the person there. */
const sharedWith = async (roomId: string, source = OLD, by?: string) => {
  const sent = send(roomId, source, by)
  extensions.follow(roomId, has.get(roomId)!)
  if (source === OLD) await extensions.own.ofRooms.turnOn(roomId, sent, source, {from: FROM, version: `v${sent.eventId}`})
  return sent
}
const open = async (source = NEW) => {
  message = {id: '1', eventId: '$m', roomId: WORKSHOP, kind: 'm.text', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, sentAt: 2, edited: false, body: `\`\`\`\n${source}\`\`\``} as Message
  location.hash = lookHref(WORKSHOP, '$m')
  const chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  await until(() => expect(page.textContent).not.toMatch(/^$|Loading…|One moment…|Checking which/))
}
const ticked = () => [...page.querySelectorAll('.chats-too label')].map(label => [label.textContent, label.querySelector('input')!.checked])
const sentTo = () => put.mock.calls.map(([roomId]) => NAMES[roomId])
const codeThere = async (roomId: string) => {
  const on = extensions.own.ofRooms.on().find(each => each.roomId === roomId)
  return on && [on.eventId, await extensions.own.code(extensions.own.whole().find(({carried}) => carried === on)!.hash)]
}
const ownCode = () => Promise.all(extensions.own.list().map(async ({rooms, hash}) => [rooms, await extensions.own.code(hash)]))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  stopClock()
  keepCodeHere()
  localStorage.clear()
  put.mockClear()
  copy.mockClear()
  answering = Promise.resolve()
  ;[has, messages, closed, unreachable, seeds, nth] = [new Map(), new Map(), [], [], [], 0]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: ({textLinksFacet}) => textLinksFacet.of({id: 'seeds', find: () => []})})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  location.hash = ''
  history.replaceState({}, '')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const everywhere = () => extensions.own.put({name: 'Seeds', source: OLD, rooms: null, from: FROM}, 'mine')

it('updates theirs, and the chats with the version that they have, with one press', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  await sharedWith(BALCONY, TOMS, '@tom:x')
  await open()
  expect(page.textContent).toContain('This updates yours, wherever you have it. Share it with these chats too? Each person there decides.')
  expect(ticked()).toEqual([['Garden clubHas the version you have now.', true], ['PondHas the version you have now.', true], ['BalconyHas another version, from Tom. You haven’t said yes to that one.', false]])
  expect(page.textContent).toContain('The code is sent to the chats you tick in your name.')
  const yes = vi.spyOn(extensions.own, 'put')
  await press('Update')
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
  expect(sentTo()).toEqual(['Garden club', 'Pond'])
  expect(put.mock.invocationCallOrder.every(order => order < yes.mock.invocationCallOrder[0]), 'the yes comes last').toBe(true)
  expect([await ownCode(), await codeThere(GARDEN), await codeThere(POND)]).toEqual([[[null, NEW]], [has.get(GARDEN)![0].eventId, NEW], [has.get(POND)![0].eventId, NEW]])
})

it('sends it only where it’s ticked, also to a chat with somebody else’s version', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await sharedWith(BALCONY, TOMS, '@tom:x')
  await open()
  await tick('Garden club')
  await tick('Balcony')
  await press('Update')
  await until(() => expect(sentTo()).toEqual(['Balcony']))
})

it('asks nothing about chats if none has it', async () => {
  await everywhere()
  send(GARDEN, code('x', 'Other'))
  extensions.follow(GARDEN, has.get(GARDEN)!)
  await open()
  expect([page.textContent!.includes('This updates yours, wherever you have it.'), page.textContent!.includes('in your name'), page.querySelector('.chats-too')]).toEqual([true, false, null])
  await press('Update')
  await until(async () => expect([sentTo(), await ownCode()]).toEqual([[], [[null, NEW]]]))
})

it('says where they may not change it, and sends a copy to just that chat', async () => {
  await sharedWith(STREET, OLD, '@tom:x')
  closed = [STREET]
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  await open()
  expect([ticked(), page.textContent!.includes('You can’t change extensions in Street party. There, the new one is only for you.')]).toEqual([[], true])
  await press('Send a copy there')
  await until(() => expect(page.querySelector('dialog')!.textContent).toContain('This is sent to “Street party”'))
  await act(async () => page.querySelector('dialog')!.dispatchEvent(new Event('close')))
  await press('Update')
  await until(() => expect(extensions.own.list()).toHaveLength(1))
  expect([sentTo(), await ownCode(), extensions.own.ofRooms.on()], 'theirs takes its place there').toEqual([[], [[[STREET], NEW]], []])
})

it('leaves out a chat where they may not change it and have none on, and one that they’ve left', async () => {
  await everywhere()
  extensions.own.turnOff('mine')
  send(STREET, OLD, '@tom:x')
  extensions.follow(STREET, has.get(STREET)!)
  await sharedWith('!left:x')
  closed = [STREET]
  await open()
  expect([ticked(), page.textContent!.includes('Street party')]).toEqual([[], false])
})

it('can’t say which one is meant where a chat has two', async () => {
  await everywhere()
  send(GARDEN, OLD, '@tom:x', 'another')
  await sharedWith(GARDEN)
  await open()
  expect([ticked(), page.textContent!.includes('Garden club has “Seeds” more than once, so it can’t be updated from here.')]).toEqual([[], true])
})

it('says which chat couldn’t be asked, and asks it again', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  unreachable = [GARDEN]
  await open()
  expect([ticked(), page.textContent!.includes('achat couldn’t find out which version Garden club has, so it won’t get this one.')]).toEqual([[], true])
  unreachable = []
  await press('Try again')
  await until(() => expect(ticked()).toEqual([['Garden clubHas the version you have now.', true]]))
})

it('names the chat that failed, tries only that one again, and sends no second message to the other', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  await open()
  unreachable = [POND]
  await press('Update')
  await until(() => expect(page.textContent).toContain('Yours is updated. Garden club has it.Pond couldn’t be updated. You’re offline. Try Pond again'))
  expect(await ownCode()).toEqual([[null, NEW]])
  expect(await extensions.own.code(extensions.own.whole().find(({carried}) => carried?.roomId === POND)!.hash), 'theirs works there').not.toBe(NEW)
  await press('Try Pond again')
  await until(() => expect(button('Try Pond again')!.disabled).toBe(false))
  unreachable = []
  const yes = vi.spyOn(extensions.own, 'putInAll')
  await press('Try Pond again')
  await until(() => expect(page.textContent).toContain('Garden club and Pond have it.'))
  expect(yes.mock.lastCall![0].posted.map(({roomId}) => roomId), 'the rest of it was said before').toEqual([POND])
  expect([sentTo(), page.querySelector('[role=alert]')]).toEqual([['Garden club', 'Pond'], null])
  await press('Close')
  expect(location.hash).toBe(roomHref(WORKSHOP))
})

it('sends nothing to a chat that got it, though that looked like a failure', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  put.mockImplementationOnce(async (roomId, {source}, id) => {
    send(roomId, source, '@me:x', id)
    throw new Error('That’s done, but achat can’t show it yet.')
  })
  await press('Update')
  await press('Try Garden club again')
  await until(() => expect(page.textContent).toContain('Garden club has it.'))
  expect(sentTo()).toEqual(['Garden club'])
})

it('goes on with theirs where the chat has the same, but for blank space at its ends', async () => {
  await everywhere()
  const before = await sharedWith(GARDEN)
  await open()
  put.mockImplementationOnce(async (roomId, {source}, id) => {
    send(roomId, `\n${source}`, '@me:x', id)
    throw new Error('That’s done, but achat can’t show it yet.')
  })
  await press('Update')
  await press('Try Garden club again')
  await until(() => expect(page.textContent).toContain('Garden club has it.'))
  const there = extensions.own.whole().find(({carried}) => carried)!
  expect([there.carried!.eventId, extensions.own.isOn(there), await ownCode()], 'nobody has said yes to exactly that').toEqual([before.eventId, false, [[null, NEW]]])
})

it('waits with the button until it’s known which chats have it', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  const {promise, resolve} = Promise.withResolvers<void>()
  answering = promise
  const opened = open()
  await vi.waitFor(() => expect(page.textContent).toContain('Checking which chats have it…'))
  expect(button('Update')!.disabled).toBe(true)
  resolve()
  await opened
  expect([button('Update')!.disabled, ticked()]).toEqual([false, [['Garden clubHas the version you have now.', true]]])
})

it('doesn’t take the place of a version that came while they were reading', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  send(GARDEN, TOMS, '@tom:x')
  await press('Update')
  await until(() => expect(page.textContent).toContain('Garden club couldn’t be updated. It got another version meanwhile. Take a look'))
  expect([sentTo(), button('Try Garden club again')]).toEqual([[], undefined])
})

it('goes on with the yes if that failed after the chats had got it, and sends nothing twice', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  vi.spyOn(extensions.own, 'put').mockRejectedValueOnce(new Error('This device is full.'))
  await press('Update')
  await until(() => expect(page.textContent).toContain('This device is full.'))
  expect([await ownCode(), page.textContent!.includes('Update “Seeds”?')], 'theirs goes on').toEqual([[[null, OLD]], true])
  unreachable = [GARDEN] // it has it, so nobody asks it again
  await press('Update')
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), await codeThere(GARDEN)]).toEqual([['Garden club'], [has.get(GARDEN)![0].eventId, NEW]])
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
})

it('can be called off before the first chat has it, and changes nothing then', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  let following!: Following
  put.mockImplementationOnce((...[, , , , given]) => new Promise((_, reject) => {
    following = given
    given.signal!.addEventListener('abort', () => reject(given.signal!.reason as Error))
  }))
  await press('Update')
  await until(() => expect(following).toBeDefined())
  await act(async () => following.onProgress!(1_000_000, 48_000_000))
  await press('Cancel')
  await settle()
  expect([page.textContent!.includes('Cancelled.'), sentTo(), await ownCode()]).toEqual([true, ['Garden club'], [[null, OLD]]])
  await press('Update')
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect(sentTo()).toEqual(['Garden club', 'Garden club'])
})

it('does all of it once a chat has it, also if they leave, and takes them nowhere then', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  await open()
  const {promise, resolve} = Promise.withResolvers<void>()
  const usual = put.getMockImplementation()!
  put.mockImplementationOnce(async (...given) => {
    given[4].onOut!()
    await promise
    return usual(...given)
  })
  await press('Update')
  await until(() => expect(put).toHaveBeenCalled())
  await act(async () => { location.hash = '#/' })
  resolve()
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), location.hash]).toEqual([['Garden club', 'Pond'], '#/'])
})

it('sends the pictures along, unless they don’t want that', async () => {
  seeds = [await pictureOf(new Uint8Array([1]))]
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  await press('Update')
  await until(() => expect(put).toHaveBeenCalledOnce())
  expect(put.mock.lastCall![1]).toMatchObject({pictures: seeds})
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
  await open(code('newer'))
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelector<HTMLInputElement>('.send-pictures input')!.click())
  await press('Update')
  await until(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put.mock.lastCall![1]).toEqual({name: 'Seeds', source: code('newer')})
})

it('leaves one off that they have off, and turns it on only if it’s on nowhere', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  extensions.own.turnOff('mine')
  await open()
  expect(button('Update and turn on')).toBeUndefined()
  await press('Update')
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
  const [mine] = extensions.own.list()
  expect([extensions.own.isOn(mine), await ownCode(), (await codeThere(GARDEN))![1]]).toEqual([false, [[null, NEW]], NEW])
  extensions.turnOff(GARDEN, has.get(GARDEN)![0])
  await open(code('newer'))
  await press('Update and turn on')
  await until(() => expect(extensions.own.isOn(extensions.own.list()[0])).toBe(true))
})

it('is the same page for whoever changes the code of their own, so that the chats get it, too', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  const chat = makeChat()
  location.hash = screenHref('extensions')
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  await settle()
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelector<HTMLButtonElement>('.extension-line')!.click())
  await press('Edit the code')
  await until(() => expect(page.querySelector('textarea')?.value).toBe(OLD))
  await act(async () => {
    const field = page.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, NEW)
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await press('Next')
  await until(() => expect(ticked()).toEqual([['Garden clubHas the version you have now.', true]]))
  await press('Update')
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), page.textContent!.includes('Update “Seeds”?')]).toEqual([['Garden club'], false])
})

it('leaves code that waits on their own page alone, and takes it along only to change it', async () => {
  await open()
  await press('Not now')
  const chat = makeChat()
  const waiting = {source: 'mine', replacing: null, rooms: null}
  chat.drafts.save('extension', 'own', waiting)
  message = {...message, body: `\`\`\`\n${NEW}\`\`\``}
  location.hash = lookHref(WORKSHOP, '$m')
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  await press('Add')
  await until(() => expect(extensions.own.list()).toHaveLength(1))
  expect(chat.drafts.saved('extension').get('own')).toEqual(waiting)
})

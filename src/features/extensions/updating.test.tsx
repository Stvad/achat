// One press that updates an extension in all places: the person's own, and the chats that have it.
import {act, useEffect, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider, useSheets} from '@/app/context'
import {messageExtrasFacet, panelsFacet, screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {panelHref, roomHref, screenHref, useRoute} from '@/app/route'
import {ScreenView} from '@/app/ScreenView'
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
import {fillIn} from './Own'
import {lookHref} from './Shown'
import * as texts from './texts'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const screens = runtime.read(screensFacet)
const Page = () => {
  const {screen, argument} = useRoute()
  const found = screens.find(({id}) => id === screen)
  return found ? <found.Component key={argument} argument={argument} /> : null
}
/** What's said beside everything else. */
let said: string | undefined
const Said = () => {
  const sheets = useSheets()
  useEffect(() => sheets.subscribe(() => { said = sheets.missed()?.words }), [sheets])
  return null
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
/** Chats that say what they have, but not what's in it. */
let unreadable: readonly string[]
let plain: readonly string[]
/** Tells the page that something changed. */
let tell: () => Promise<void>
/** What a chat waits for before it answers. */
let answering: Promise<void>
let message: Message
/** Whether a message's words say that it puts an extension into the chat. */
let isBodyKnown: boolean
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
  if (unreadable.includes(roomId)) throw new Error('achat can’t read its code.')
  const {source, by} = messages.get(eventId)!
  return {source, name: readClaims(source).name, hash: await hashOf(source), size: source.length, version: `v${eventId}`, writtenBy: by === '@me:x' ? 'Me' : 'Tom', writer: {id: by, mine: by === '@me:x'}, encrypted: true, after: null, afterId: null, trustIssue: null}
}
const current = async (roomId: string) => {
  await answering
  need(roomId)
  return has.get(roomId) ?? []
}
const copy = vi.fn(async (pictures: readonly object[], _roomId: string, _following: Following) => pictures) // eslint-disable-line @typescript-eslint/no-unused-vars
const makeChat = () => {
  const [listeners, version] = [new Set<() => void>(), {now: 0}]
  tell = () => act(async () => {
    version.now++
    listeners.forEach(listener => listener())
  })
  return standIn({
  subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)), version: () => version.now,
  rooms: () => Object.entries(NAMES).map(([id, name]) => ({id, name, encrypted: true, invited: false, lastActivity: 1})), room: (id: string) => (NAMES[id] ? {id, name: NAMES[id], encrypted: !plain.includes(id)} : null),
  oneMessage: async () => message, ownExtensions: {list: () => null}, drafts: createDevice().reopen(),
  identities: {of: () => ({trust: 'verified', unconfirmed: []}), look: async () => ({trust: 'verified', unconfirmed: []})},
  extensionPictures: {in: async () => seeds, copy},
  roomExtensions: {put, current, ask: current, look: about, load: about, isLost: async () => false, list: (roomId: string) => has.get(roomId) ?? [], mayChange: async (roomId: string) => !closed.includes(roomId), putBy: async () => (isBodyKnown ? 'seeds' : null), forEveryone: async () => ({isOn: false, mayDecide: false})},
  } as never)
}
const FROM = {id: '@claude:x', name: 'Claude', isChanged: false, isSure: true, sentAt: 1}
/** The chat has it, and it's on for the person there. */
const sharedWith = async (roomId: string, source = OLD, by?: string) => {
  const sent = send(roomId, source, by)
  extensions.follow(roomId, has.get(roomId)!)
  if (source === OLD) await extensions.own.ofRooms.turnOn(roomId, sent, source, {from: FROM, version: `v${sent.eventId}`})
  return sent
}
const open = async (source = NEW, over: Partial<Message> = {}) => {
  message = {id: '1', eventId: '$m', roomId: WORKSHOP, kind: 'm.text', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, sentAt: 2, edited: false, body: `\`\`\`\n${source}\`\`\``, ...over} as Message
  location.hash = lookHref(message.roomId, message.eventId!)
  await act(async () => root.render(null)) // or the page from before would still be there
  const chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /><Said /></AppProvider>))
  await until(() => expect(['', texts.loading, texts.oneMoment, texts.checkingChats].filter(words => (words ? page.textContent!.includes(words) : !page.textContent))).toEqual([]))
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
  ;[isBodyKnown, said] = [true, undefined]
  ;[has, messages, closed, unreachable, unreadable, plain, seeds, nth] = [new Map(), new Map(), [], [], [], [], [], 0]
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
  expect(page.textContent).toContain(`${texts.updatesYours} ${texts.shareToo(3, true)}`)
  expect(ticked()).toEqual([[`Garden club${texts.hasYourVersion}`, true], [`Pond${texts.hasYourVersion}`, true], [`Balcony${texts.hasAnotherFrom('Tom')} ${texts.notAgreedToThat}`, false]])
  expect(page.textContent).toContain(texts.goesOutInYourName)
  const yes = vi.spyOn(extensions.own, 'put')
  await press(texts.update)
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
  await press(texts.update)
  await until(() => expect(sentTo()).toEqual(['Balcony']))
})

it('asks nothing about chats if none has it', async () => {
  await everywhere()
  send(GARDEN, code('x', 'Other'))
  extensions.follow(GARDEN, has.get(GARDEN)!)
  await open()
  expect([page.textContent!.includes(texts.updatesYours), page.textContent!.includes(texts.goesOutInYourName), page.querySelector('.chats-too')]).toEqual([true, false, null])
  await press(texts.update)
  await until(async () => expect([sentTo(), await ownCode()]).toEqual([[], [[null, NEW]]]))
})

it('says where they may not change it, and sends a copy to just that chat', async () => {
  await sharedWith(STREET, OLD, '@tom:x')
  closed = [STREET]
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  await open()
  expect([ticked(), page.textContent!.includes(texts.onlyForYouThere('Street party'))]).toEqual([[], true])
  await press(texts.sendACopyThere)
  await until(() => expect(page.querySelector('dialog')!.textContent).toContain('This is sent to “Street party”'))
  await act(async () => page.querySelector('dialog')!.dispatchEvent(new Event('close')))
  await press(texts.update)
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
  expect([ticked(), page.textContent!.includes(texts.hasItMoreThanOnce('Garden club', 'Seeds'))]).toEqual([[], true])
})

it('says which chat couldn’t be asked, and asks it again', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  unreachable = [GARDEN]
  await open()
  expect([ticked(), page.textContent!.includes(texts.unknownThere('Garden club'))]).toEqual([[], true])
  unreachable = []
  await press(texts.tryAgain)
  await until(() => expect(ticked()).toEqual([[`Garden club${texts.hasYourVersion}`, true]]))
})

it('names the chat that failed, tries only that one again, and sends no second message to the other', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  await open()
  unreachable = [POND]
  await press(texts.update)
  await until(() => expect(page.textContent).toContain(`${texts.yoursIsUpdated} ${texts.haveIt('Garden club', 1)}${texts.couldNotUpdate('Pond')} You’re offline. ${texts.tryOneAgain('Pond')}`))
  expect(await ownCode()).toEqual([[null, NEW]])
  expect(await extensions.own.code(extensions.own.whole().find(({carried}) => carried?.roomId === POND)!.hash), 'theirs works there').not.toBe(NEW)
  await press(texts.tryOneAgain('Pond'))
  await until(() => expect(button(texts.tryOneAgain('Pond'))!.disabled).toBe(false))
  unreachable = []
  const yes = vi.spyOn(extensions.own, 'putInAll')
  await press(texts.tryOneAgain('Pond'))
  await until(() => expect(page.textContent).toContain(texts.haveIt('Garden club and Pond', 2)))
  expect(yes.mock.lastCall![0].posted.map(({roomId}) => roomId), 'the rest of it was said before').toEqual([POND])
  expect([sentTo(), page.querySelector('[role=alert]')]).toEqual([['Garden club', 'Pond'], null])
  await press(texts.close)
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
  await press(texts.update)
  await press(texts.tryOneAgain('Garden club'))
  await until(() => expect(page.textContent).toContain(texts.haveIt('Garden club', 1)))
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
  await press(texts.update)
  await press(texts.tryOneAgain('Garden club'))
  await until(() => expect(page.textContent).toContain(texts.haveIt('Garden club', 1)))
  const there = extensions.own.whole().find(({carried}) => carried)!
  expect([there.carried!.eventId, extensions.own.isOn(there), await ownCode()], 'nobody has said yes to exactly that').toEqual([before.eventId, false, [[null, NEW]]])
})

it('waits with the button until it’s known which chats have it', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  const {promise, resolve} = Promise.withResolvers<void>()
  answering = promise
  const opened = open()
  await vi.waitFor(() => expect(page.textContent).toContain(texts.checkingChats))
  expect(button(texts.update)!.disabled).toBe(true)
  resolve()
  await opened
  expect([button(texts.update)!.disabled, ticked()]).toEqual([false, [[`Garden club${texts.hasYourVersion}`, true]]])
})

it('doesn’t take the place of a version that came while they were reading', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  send(GARDEN, TOMS, '@tom:x')
  await press(texts.update)
  await until(() => expect(page.textContent).toContain(`${texts.couldNotUpdate('Garden club')} ${texts.gotAnotherMeanwhile} ${texts.takeALook}`))
  expect([sentTo(), button(texts.tryOneAgain('Garden club'))]).toEqual([[], undefined])
})

it('goes on with the yes if that failed after the chats had got it, and sends nothing twice', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  vi.spyOn(extensions.own, 'put').mockRejectedValueOnce(new Error('This device is full.'))
  await press(texts.update)
  await until(() => expect(page.textContent).toContain('This device is full.'))
  expect([await ownCode(), page.textContent!.includes(texts.askUpdate('Seeds'))], 'theirs goes on').toEqual([[[null, OLD]], true])
  expect([ticked(), page.querySelector('.error')!.textContent, page.textContent!.includes(texts.hasThisAlready('Garden club'))]).toEqual([[], `This device is full. ${texts.haveItAlready('Garden club', 1)} ${texts.yoursIsNotUpdated}`, true])
  unreachable = [GARDEN] // it has it, so nobody asks it again
  await press(texts.update)
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), await codeThere(GARDEN)]).toEqual([['Garden club'], [has.get(GARDEN)![0].eventId, NEW]])
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
})

it('sends nothing if they couldn’t have it themselves', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  vi.spyOn(extensions.own, 'mayAdd').mockRejectedValueOnce(new Error('You have too many extensions to save another one.'))
  await press(texts.update)
  await until(() => expect(page.textContent).toContain('You have too many extensions'))
  expect([sentTo(), await ownCode()]).toEqual([[], [[null, OLD]]])
})

it('names a chat where one couldn’t be read, also if they haven’t decided about it, and doesn’t call that another version', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await sharedWith(BALCONY, TOMS, '@tom:x')
  unreadable = [GARDEN, BALCONY]
  await open()
  expect(ticked()).toEqual([])
  for (const name of ['Garden club', 'Balcony']) expect(page.textContent).toContain(texts.unknownThere(name))
  unreadable = []
  await open(code('newer'))
  unreadable = [GARDEN]
  await press(texts.update)
  await until(() => expect(page.textContent).toContain(`${texts.couldNotUpdate('Garden club')} ${texts.cannotFindOut} ${texts.tryOneAgain('Garden club')}`))
})

it('asks again once achat knows that they may change it there', async () => {
  await sharedWith(STREET)
  closed = [STREET]
  await open()
  expect([ticked(), page.textContent!.includes(texts.onlyForYouThere('Street party'))]).toEqual([[], true])
  closed = []
  await tell()
  await until(() => expect(ticked()).toEqual([[`Street party${texts.hasYourVersion}`, true]]))
})

it('says who can read it in a chat that isn’t encrypted, and where the chat’s one comes on', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  send(BALCONY, TOMS, '@tom:x')
  extensions.follow(BALCONY, has.get(BALCONY)!)
  plain = [GARDEN]
  await open()
  expect(ticked()[0][0]).toBe(`Garden club${texts.hasYourVersion} It isn’t encrypted: everyone there and its server can read it.`)
  expect(page.textContent).not.toContain(texts.isOnRightAway('Balcony'))
  await tick('Balcony')
  expect([ticked()[1][0], page.textContent!.includes(`${texts.isOnRightAway('Balcony')} ${texts.everyoneThereSees}`)]).toEqual([`Balcony${texts.hasAnotherFrom('Tom')} ${texts.notAgreedToThat}`, true])
  await press(texts.update)
  await until(async () => expect(await codeThere(BALCONY)).toEqual([has.get(BALCONY)![0].eventId, NEW]))
})

it('drops a press that was under way when the chats appeared', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  const {promise, resolve} = Promise.withResolvers<void>()
  answering = promise
  const opened = open()
  await vi.waitFor(() => expect(page.textContent).toContain(texts.checkingChats))
  passTime(SECOND_TAP_MS)
  resolve()
  await opened
  await act(async () => button(texts.keepMine)!.click())
  expect(location.hash).toBe(lookHref(WORKSHOP, '$m'))
  await press(texts.keepMine)
  expect(location.hash).toBe(roomHref(WORKSHOP))
})

it('has a title of its own, and doesn’t say that it updates what’s there already', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  await act(async () => root.render(<AppProvider chat={makeChat()} runtime={runtime} extensions={extensions}><ScreenView screen="extension" argument={`${WORKSHOP} $m`} /></AppProvider>))
  await until(() => expect(page.querySelector('h2')!.textContent).toBe(texts.update))
  await open(OLD)
  expect([page.textContent!.includes(texts.youHaveIt.on), page.textContent!.includes(texts.updatesYours)]).toEqual([true, false])
  await open(code('x', 'Other'))
  await act(async () => root.render(<AppProvider chat={makeChat()} runtime={runtime} extensions={extensions}><ScreenView screen="extension" argument={`${WORKSHOP} $m`} /></AppProvider>))
  await until(() => expect([page.querySelector('h2')!.textContent, page.querySelector('h3')?.textContent]).toEqual([texts.addAnExtension, texts.askAdd('Other')]))
})

it('is where the line in a chat leads, too, so that their other chats get it', async () => {
  const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  const {eventId} = send(GARDEN, NEW, '@tom:x')
  extensions.follow(GARDEN, has.get(GARDEN)!)
  const line: Partial<Message> = {roomId: GARDEN, eventId, kind: 'm.notice', body: 'Shared', senderId: '@tom:x', senderName: 'Tom'}
  await open(NEW, line)
  expect([ticked(), page.textContent!.includes(texts.hasThisAlready('Garden club'))]).toEqual([[[`Pond${texts.hasYourVersion}`, true]], true])
  const draw = () => act(async () => root.render(<AppProvider chat={makeChat()} runtime={runtime} extensions={extensions}><InMessage message={message} /></AppProvider>))
  const link = () => page.querySelector('.extension-card a')
  await draw()
  await until(() => expect([link()?.textContent, link()?.getAttribute('href')]).toEqual([texts.seeWhatChanged, lookHref(GARDEN, eventId)]))
  extensions.turnOff(GARDEN, has.get(GARDEN)![0])
  extensions.turnOff(POND, has.get(POND)![0])
  await draw()
  await until(() => expect([link()?.textContent, link()?.getAttribute('href')], 'the chat has it, so it’s turned on there').toEqual([texts.takeALook, panelHref(GARDEN, 'extensions')]))
})

describe('from a page about one chat, it’s where the other chats get it, too:', () => {
  /** With another version in Garden club than in Pond, and what leads on from there. */
  const leadsOn = async (what: ReactNode, label: string) => {
    extensions.follow(GARDEN, has.get(GARDEN)!)
    const chat = makeChat()
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
    await until(() => expect(page.textContent).not.toContain(texts.loading))
    passTime(SECOND_TAP_MS)
    await act(async () => page.querySelector<HTMLElement>('.extension-line[aria-expanded=false]')?.click())
    const link = () => [...page.querySelectorAll('a')].find(({textContent}) => textContent === label)?.getAttribute('href')
    await until(() => expect(link()).toBeDefined())
    return link()
  }
  const openIt = async () => {
    const [{eventId}] = has.get(GARDEN)!
    isBodyKnown = false // the chat's list says it, too
    await open('', {kind: 'm.notice', eventId, roomId: GARDEN, senderId: '@tom:x', body: 'Seeds'})
    expect(ticked()).toEqual([[`Pond${texts.hasYourVersion}`, true]])
  }

  it('“See what changed” in their list', async () => {
    await everywhere()
    await sharedWith(POND)
    extensions.turnOff(GARDEN, await sharedWith(GARDEN))
    const {eventId} = send(GARDEN, TOMS, '@tom:x')
    const [{Component: Own}] = screens
    expect(await leadsOn(<Own argument={null} />, texts.seeWhatChanged)).toBe(lookHref(GARDEN, eventId))
    await openIt()
  })

  it('“Edit the code” on the chat’s page, if another chat has it', async () => {
    const Panel = runtime.read(panelsFacet)[0].Component
    const field = () => page.querySelector('textarea')
    const edit = async () => {
      await act(async () => root.render(null))
      const chat = makeChat()
      const draw = (what: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
      await draw(<Panel roomId={GARDEN} argument={null} onClose={() => {}} />)
      await press(texts.editCode)
      return () => draw(<Page />)
    }
    const mine = await sharedWith(GARDEN)
    location.hash = panelHref(GARDEN, 'extensions')
    await edit()
    await until(() => expect(field()?.value).toBe(OLD))
    expect(location.hash, 'there’s no other').toBe(panelHref(GARDEN, 'extensions'))
    await sharedWith(POND)
    extensions.turnOff(GARDEN, mine)
    await edit()
    await until(() => expect(field()).toBeTruthy())
    expect(location.hash, 'it isn’t theirs there').toBe(panelHref(GARDEN, 'extensions'))
    await extensions.own.ofRooms.turnOn(GARDEN, mine, OLD, {from: FROM, version: `v${mine.eventId}`})
    const drawPage = await edit()
    await until(() => expect(location.hash, 'what’s to be edited is there by then').not.toBe(panelHref(GARDEN, 'extensions')))
    await drawPage()
    await until(() => expect(field()).toBeTruthy())
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), NEW)
      field()!.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await press(texts.next)
    await until(() => expect(ticked()).toEqual([[`Garden club${texts.hasYourVersion}`, true], [`Pond${texts.hasYourVersion}`, true]]))
  })

  it('“Update” on the chat’s page, if another chat has it', async () => {
    const Panel = runtime.read(panelsFacet)[0].Component
    await everywhere()
    await sharedWith(GARDEN)
    const {eventId} = send(GARDEN, NEW, '@tom:x')
    const chatsPage = <Panel roomId={GARDEN} argument={null} onClose={() => {}} />
    await expect(leadsOn(chatsPage, `${texts.useThisVersion}…`)).rejects.toThrow()
    expect(button(texts.useThisVersion), 'there’s nothing else to say').toBeDefined()
    await act(async () => root.render(null))
    await sharedWith(POND)
    expect(await leadsOn(chatsPage, `${texts.useThisVersion}…`)).toBe(lookHref(GARDEN, eventId))
    expect([button(texts.useThisVersion), page.textContent!.includes(texts.nextPageAsksWhere)]).toEqual([undefined, true])
    await openIt()
    await press(texts.update)
    await until(() => expect(sentTo()).toEqual(['Pond']))
    await until(async () => expect([await ownCode(), await codeThere(POND)]).toEqual([[[null, NEW]], [has.get(POND)![0].eventId, NEW]]))
  })
})

it('can be called off at each chat, and says which ones got it', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND, BALCONY]) await sharedWith(roomId)
  await open()
  const usual = put.getMockImplementation()!
  put.mockImplementationOnce(usual).mockImplementationOnce((...[, , , , given]) => new Promise((_, reject) => {
    given.onProgress!(1_000_000, 48_000_000)
    given.signal!.addEventListener('abort', () => reject(given.signal!.reason as Error))
  }))
  await press(texts.update)
  expect(button(texts.editCode)!.disabled).toBe(true)
  await press(texts.cancel)
  await until(() => expect(page.textContent).toContain(`${texts.yoursIsUpdated} ${texts.haveIt('Garden club', 1)}${texts.couldNotUpdate('Pond')} ${texts.cancelled} ${texts.tryOneAgain('Pond')}${texts.couldNotUpdate('Balcony')} ${texts.cancelled} ${texts.tryOneAgain('Balcony')}`))
  expect([await ownCode(), sentTo()]).toEqual([[[null, NEW]], ['Garden club', 'Pond']])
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
  await press(texts.update)
  await until(() => expect(following).toBeDefined())
  await act(async () => following.onProgress!(1_000_000, 48_000_000))
  await press(texts.cancel)
  await settle()
  expect([page.textContent!.includes(texts.cancelled), sentTo(), await ownCode()]).toEqual([true, ['Garden club'], [[null, OLD]]])
  await press(texts.update)
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect(sentTo()).toEqual(['Garden club', 'Garden club'])
})

it('does all of it once a chat has it, also if they leave, and takes them nowhere then', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND, STREET]) await sharedWith(roomId)
  await open()
  const {promise, resolve} = Promise.withResolvers<void>()
  const usual = put.getMockImplementation()!
  put.mockImplementationOnce(usual).mockImplementationOnce(async (...given) => {
    await promise
    return usual(...given)
  })
  await press(texts.update)
  await until(() => expect(put).toHaveBeenCalledTimes(2))
  await act(async () => { location.hash = '#/' })
  await until(() => expect(page.textContent).toBe(''))
  resolve()
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), location.hash]).toEqual([['Garden club', 'Pond', 'Street party'], '#/'])
  for (const roomId of [POND, STREET]) expect(await codeThere(roomId)).toEqual([has.get(roomId)![0].eventId, NEW])
})

it('sends the pictures along, unless they don’t want that', async () => {
  seeds = [await pictureOf(new Uint8Array([1]))]
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  await press(texts.update)
  await until(() => expect(put).toHaveBeenCalledOnce())
  expect(put.mock.lastCall![1]).toMatchObject({pictures: seeds})
  expect(said).toBeUndefined()
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
  await open(code('newer'))
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelector<HTMLInputElement>('.send-pictures input')!.click())
  await press(texts.update)
  await until(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put.mock.lastCall![1]).toEqual({name: 'Seeds', source: code('newer')})
})

it('says afterwards which pictures a chat didn’t get', async () => {
  seeds = [await pictureOf(new Uint8Array([1]))]
  copy.mockImplementationOnce(async (_, __, {onLeftOut}) => (onLeftOut!('lost'), []))
  await everywhere()
  await sharedWith(GARDEN)
  await open()
  await press(texts.update)
  await until(() => expect(said).toBe(texts.sentWithoutSome(1)))
})

it('says for more chats, too, what’s different from another one that they have, and whose that is', async () => {
  const more = async (source: string, by: string) => {
    await extensions.own.ofRooms.turnOn(GARDEN, send(GARDEN, NEW, '@claude:x'), NEW, {from: FROM}) // not opened, so a yes to another version leaves it alone
    await extensions.own.ofRooms.turnOn(BALCONY, await sharedWith(BALCONY, source, by), source, {from: {...FROM, id: by, name: 'Tom'}})
    const chat = makeChat()
    await fillIn(chat, [], {source: NEW, onlyIn: GARDEN, here: GARDEN, from: {name: 'Claude', id: '@claude:x', encrypted: true, trustIssue: null, original: NEW}})
    await act(async () => root.render(null))
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
    await until(() => expect(page.textContent).toContain(texts.askUseInMore('Seeds')))
    await settle()
    return [!!page.querySelector('.changes'), page.textContent!.includes(`${texts.fromSomeoneElse} ${texts.yoursIsFrom('Tom')}`)]
  }
  expect(await more(TOMS, '@tom:x')).toEqual([true, true])
  expect(await more(NEW, '@claude:x')).toEqual([false, false])
})

it('doesn’t say of theirs which chats have the same code: the line above says where they have it', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  location.hash = screenHref('extensions')
  const chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelector<HTMLElement>('.extension-line')!.click())
  await press(texts.showCode)
  await until(() => expect(page.querySelector('.code-id code')?.textContent).toMatch(/\w{4}/))
  await settle()
  expect(page.textContent).not.toContain(texts.sameCodeAsIn('Garden club'))
})

it('leaves one off that they have off, and turns it on only if it’s on nowhere', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  extensions.own.turnOff('mine')
  await open()
  expect(button(`${texts.update} ${texts.andTurnOn}`)).toBeUndefined()
  await press(texts.update)
  await until(() => expect(location.hash).toBe(roomHref(WORKSHOP)))
  const [mine] = extensions.own.list()
  expect([extensions.own.isOn(mine), await ownCode(), (await codeThere(GARDEN))![1]]).toEqual([false, [[null, NEW]], NEW])
  extensions.turnOff(GARDEN, has.get(GARDEN)![0])
  await open(code('newer'))
  await press(`${texts.update} ${texts.andTurnOn}`)
  await until(() => expect(extensions.own.isOn(extensions.own.list()[0])).toBe(true))
})

it('is the same page for whoever changes the code of their own, so that the chats get it, too', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  await change(NEW)
  await until(() => expect(ticked()).toEqual([[`Garden club${texts.hasYourVersion}`, true]]))
  await press(texts.update)
  await until(async () => expect(await ownCode()).toEqual([[null, NEW]]))
  expect([sentTo(), page.textContent!.includes(texts.askUpdate('Seeds'))]).toEqual([['Garden club'], false])
})

/** On their own page, with other code for what they have. */
const change = async (source: string) => {
  const chat = makeChat()
  location.hash = screenHref('extensions')
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  await settle()
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelector<HTMLButtonElement>('.extension-line')!.click())
  await press(texts.editCode)
  await until(() => expect(page.querySelector('textarea')?.value).toBe(OLD))
  await act(async () => {
    const field = page.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, source)
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await press(texts.next)
  return chat
}
it('doesn’t keep code as if it still waited once they have it, though a chat didn’t get it', async () => {
  await everywhere()
  await sharedWith(GARDEN)
  const chat = await change(NEW)
  await until(() => expect(ticked()).toHaveLength(1))
  expect(chat.drafts.saved('extension').has('own')).toBe(true)
  unreachable = [GARDEN]
  await press(texts.update)
  await until(() => expect(page.textContent).toContain(texts.couldNotUpdate('Garden club')))
  expect(chat.drafts.saved('extension').has('own')).toBe(false)
  await press(texts.editCode)
  expect([page.querySelector('textarea')?.value, document.querySelector('dialog')], 'without a question').toEqual([NEW, null])
})
it('says that the chats keep the old one if it gets another name', async () => {
  await everywhere()
  for (const roomId of [GARDEN, POND]) await sharedWith(roomId)
  await change(NEW.replace('Seeds', 'Plants'))
  await until(() => expect(page.textContent).toContain(`${texts.replacesYours('Seeds')} ${texts.onAllDevices} ${texts.otherNameOtherExtension} ${texts.chatsKeep('Garden club and Pond', 2, 'Seeds')}`))
})

it('leaves code that waits on their own page alone, and takes it along only to change it', async () => {
  await open()
  await press(texts.notNow)
  const chat = makeChat()
  const waiting = {source: 'mine', replacing: null, rooms: null}
  chat.drafts.save('extension', 'own', waiting)
  message = {...message, body: `\`\`\`\n${NEW}\`\`\``}
  location.hash = lookHref(WORKSHOP, '$m')
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page /></AppProvider>))
  await press(texts.add)
  await until(() => expect(extensions.own.list()).toHaveLength(1))
  expect(chat.drafts.saved('extension').get('own')).toEqual(waiting)
})

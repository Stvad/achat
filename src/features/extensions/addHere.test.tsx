import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet, screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionCode, ExtensionPicture, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Larger} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'
import {pointing} from '../changeThis/pointing'
import {workshop} from '../changeThis/workshop'
import {extensionsFeature} from './index'
import * as texts from './texts'

// Adding an extension on a chat's page, from those that the person has.

const [HERE, THERE] = ['!here:x', '!there:x']
const NAMES: Record<string, string> = {[HERE]: 'Garden club', [THERE]: 'Balcony'}
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Panel}] = runtime.read(panelsFacet)
const {Component: YourExtensions} = runtime.read(screensFacet).find(({id}) => id === 'extensions')!
const code = (name: string, more = '') => `/** @name ${name}\n * @description What ${name} does. */${more}`
const TEA = code('Tea timer')
const ANN = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}

let root: Root
let page: HTMLElement
let extensions: ReturnType<typeof createExtensions>
/** By room. */
let has: Record<string, RoomExtension[]>
/** By message. */
let sources: Record<string, string>
let mayChange: boolean
const put = vi.fn(async (roomId: string, {source}: {source: string}): Promise<RoomExtension & {version: string}> => {
  sources.$put = source
  const added = {id: 'new', eventId: '$put', addedBy: '@me:x'}
  has[roomId] = [...has[roomId], added]
  return {...added, version: '$put'}
})
const copy = vi.fn(async (pictures: readonly ExtensionPicture[]) => pictures)
const codeOf = async (eventId: string): Promise<ExtensionCode> => ({source: sources[eventId], name: readClaims(sources[eventId]).name, hash: await hashOf(sources[eventId]), size: 9, writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, version: eventId, isAsWritten: true, after: null, afterId: null})
const load = vi.fn(async (_: string, {eventId}: {eventId: string}) => codeOf(eventId))
const look = vi.fn(async (_: string, {eventId}: {eventId: string}) => codeOf(eventId))
const room = (id: string) => ({id, name: NAMES[id], encrypted: true, invited: false})
/** Goes up with each change. */
let version = 0
const makeChat = () => standIn({
  version: () => version,
  drafts: createDevice().reopen(), rooms: () => [HERE, THERE].map(room), room, ownExtensions: {list: () => null, pictures: async () => []}, people: {inRoom: async () => []},
  identities: {of: () => null, look: async () => ({trust: 'none', unconfirmed: []})},
  extensionPictures: {copy, load: async () => new Blob()},
  roomExtensions: {
    list: id => has[id], current: async id => has[id], ask: async id => has[id], mayChange: async () => mayChange, put, load, look,
    forEveryone: async () => ({isOn: false, mayDecide: false}),
  },
})
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const until = (isSo: () => void) => vi.waitFor(async () => {
  await settle()
  isSo()
})
const sheet = () => page.querySelector('dialog')
const button = (name: string) => [...(sheet() ?? page).querySelectorAll<HTMLButtonElement>('button')].find(each => (each.getAttribute('aria-label') ?? each.textContent).startsWith(name))
const [JUST_ME, EVERYONE] = [texts.oneJustForMe('Tea timer'), texts.oneForEveryoneHere('Tea timer')]
const press = async (name: string) => {
  await until(() => expect(button(name)?.disabled, name).toBe(false))
  passTime(SECOND_TAP_MS)
  await act(async () => button(name)!.click())
  await settle()
}
const mine = (name: string, rooms: readonly string[] | null, id: string, source = code(name)) => extensions.own.put({name, source, rooms, from: ANN}, id)
const post = (roomId: string, id: string, source: string) => {
  sources[`$${id}`] = source
  const extension = {id, eventId: `$${id}`, addedBy: '@ann:x'}
  has[roomId] = [...has[roomId], extension]
  return extension
}
/** The chat's page, again if it's there already. */
let chat: ReturnType<typeof makeChat>
const draw = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><div className="room"><Panel roomId={HERE} argument={null} onClose={() => {}} /></div></AppProvider>))
const open = async () => {
  extensions.follow(HERE, has[HERE])
  chat = makeChat()
  await draw()
  await press(texts.addAnExtension)
  await until(() => expect(sheet()!.textContent).toContain(texts.somethingNew))
}
const rows = () => [...sheet()!.querySelectorAll('.yours > li')]
const row = (name = 'Tea timer') => rows().find(each => each.querySelector('b')!.textContent === name)!.textContent
const justMine = () => [...page.querySelectorAll('.just-for-you .where')].map(({textContent}) => textContent)
/** Somebody else adds one to this chat meanwhile. */
const meanwhile = async (name = 'Cake') => {
  post(HERE, name, code(name))
  version++
  await act(async () => extensions.follow(HERE, has[HERE]))
  await draw()
  await settle()
}
/** Where each of theirs is, and whether it's on. */
const places = (name = 'Tea timer') => extensions.own.placesOf(name).map(({rooms, isOn}) => [rooms, isOn])

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  stopClock()
  localStorage.clear()
  vi.clearAllMocks()
  for (const read of [look, load]) read.mockImplementation(async (_, {eventId}) => codeOf(eventId))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ;[has, sources, mayChange] = [{[HERE]: [], [THERE]: []}, {}, true]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: ({textLinksFacet}) => textLinksFacet.of({id: 'x', find: () => []})})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  pointing.set('off')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('begins with those that they have and this chat doesn’t, with what each does and where it’s on', async () => {
  const carried = post(THERE, 'seeds', code('Seed counter'))
  await extensions.turnOn(THERE, carried, sources.$seeds)
  await mine('Tea timer', [THERE], 'tea')
  await mine('Colours', null, 'colours')
  await mine('Big photos', null, 'big')
  extensions.own.turnOff('big')
  await mine('Cake', null, 'cake')
  post(HERE, 'cake', code('CAKE', ' // theirs'))
  await open()
  expect(sheet()!.getAttribute('aria-label')).toBe(texts.addTo('Garden club'))
  await until(() => expect([...rows()].map(({textContent}) => textContent)).toEqual([
    `Tea timerWhat Tea timer does.${texts.onWhere(texts.inChats('Balcony'))}${texts.justMe}${texts.everyoneHere}`, `ColoursWhat Colours does.${texts.onAlready}${texts.everyoneHere}`, `Big photosWhat Big photos does.${texts.states.off}${texts.justMe}${texts.everyoneHere}`, `Seed counterWhat Seed counter does.${texts.onWhere(texts.inChats('Balcony'))}${texts.justMe}${texts.everyoneHere}`,
  ]))
})

it('leaves out what was only of this chat and is gone there, and what they have from this chat, though its name can’t be read', async () => {
  await extensions.turnOn(HERE, post(HERE, 'gone', code('Gone')), sources.$gone)
  has[HERE] = []
  await extensions.turnOn(HERE, post(HERE, 'tea', TEA), TEA)
  await mine('Tea timer', [THERE], 'tea')
  await mine('Colours', null, 'colours')
  look.mockRejectedValue(new Error('The server doesn’t answer.'))
  await open()
  expect(rows().map(each => each.querySelector('b')!.textContent)).toEqual(['Colours'])
})

it('has only something new for whoever has none', async () => {
  await open()
  expect(sheet()!.textContent).not.toContain(texts.oneOfYours)
  await press(texts.pasteOrChoose)
  expect([sheet(), page.querySelector('textarea') !== null]).toEqual([null, true])
})

it('lists their own that are on here, once each, and none that the chat has too', async () => {
  await mine('Tea timer', [THERE, HERE], 'tea')
  await mine('Colours', null, 'colours')
  await mine('Colours', [HERE], 'colours again', code('COLOURS'))
  await mine('Elsewhere', [THERE], 'elsewhere')
  await mine('Big photos', null, 'big')
  extensions.own.turnOff('big')
  await mine('Cake', null, 'cake')
  post(HERE, 'cake', code('CAKE', ' // theirs'))
  await open()
  await until(() => expect(justMine()).toEqual([`“Tea timer”${texts.turnOffHere}${texts.open}`, `${texts.areOnInEveryChat('“Colours”', 1)}${texts.yourExtensions}`]))
  expect(page.querySelector('.just-for-you h3')!.textContent).toBe(texts.justForYouHere)
  expect([...page.querySelectorAll('.just-for-you a')].map(each => each.getAttribute('href'))).toEqual(['#/screen/extensions/tea', '#/screen/extensions/colours'])
  await mine('Big photos', null, 'big')
  await draw()
  await until(() => expect(justMine()[1]).toBe(`${texts.areOnInEveryChat('“Colours” and “Big photos”', 2)}${texts.yourExtensions}`))
  expect(page.querySelector('.just-for-you .where:last-of-type a')!.getAttribute('href')).toBe('#/screen/extensions')
})

it('says of theirs on the chat’s page and in the list why it doesn’t work, also of one that’s on in every chat', async () => {
  await mine('Tea timer', [THERE, HERE], 'tea')
  await mine('Colours', null, 'colours')
  await mine('Elsewhere', [THERE], 'elsewhere')
  vi.spyOn(extensions.own, 'state').mockReturnValue({kind: 'slow'})
  await open()
  const slow = texts.states.slow
  await until(() => expect(justMine()).toEqual([`“Tea timer”${slow}${texts.turnOffHere}${texts.open}`, `“Colours”${texts.onInEveryChat} ${slow}${texts.open}`]))
  expect(row('Elsewhere')).toContain(`does.${slow}`)
  expect(row('Colours')).toContain(`${texts.onAlready} ${slow}`)
})

it('turns one of theirs off only in this chat', async () => {
  await mine('Tea timer', [THERE, HERE], 'tea')
  await mine('Colours', [HERE], 'colours')
  await open()
  await act(async () => sheet()!.dispatchEvent(new Event('close')))
  await until(() => expect(justMine()).toHaveLength(2))
  await press(texts.turnOneOffHere('Tea timer'))
  await press(texts.turnOneOffHere('Colours'))
  await until(() => expect(justMine()).toEqual([]))
  expect([places(), places('Colours')]).toEqual([[[[THERE], true]], [[[HERE], false]]])
})

it('leads to its line in “Your extensions”, which is open there', async () => {
  await mine('Tea timer', [HERE], 'tea')
  await mine('Colours', [HERE], 'colours')
  chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><YourExtensions argument="colours" /></AppProvider>))
  await settle()
  expect([...page.querySelectorAll('.extension-line')].map(each => [each.textContent, each.getAttribute('aria-expanded')])).toEqual([[`“Tea timer”${texts.onWhere(texts.inChats('Garden club'))}`, 'false'], [`“Colours”${texts.onWhere(texts.inChats('Garden club'))}`, 'true']])
})

const paste = async (source: string) => {
  await press(texts.pasteOrChoose)
  await act(async () => {
    const field = page.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, source)
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await press(texts.next)
}
const heading = () => (sheet() ?? page).querySelector('h3')!.textContent
it('begins with everyone here for pasted code that they don’t have, and they can keep it to themselves', async () => {
  await open()
  await paste(TEA)
  expect(heading()).toBe(texts.askAdd('Tea timer'))
  await until(() => expect(page.textContent).toContain(`${texts.chatGetsMessage} ${texts.eachDecidesToTurnOn}`))
  expect(page.textContent).toContain(texts.everyoneIn('Garden club'))
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelectorAll<HTMLInputElement>('input[name=for-whom]')[1].click())
  await press(texts.add)
  await until(() => expect(justMine()).toEqual([`“Tea timer”${texts.turnOffHere}${texts.open}`]))
  expect([places(), put.mock.calls]).toEqual([[[[HERE], true]], []])
})

it('shares pasted code with this chat, also if they have one with its name only elsewhere', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await paste(code('Tea timer', ' // better'))
  expect(heading()).toBe(texts.askShare('Tea timer', 'Garden club'))
  await until(() => expect(page.textContent).toContain(texts.updatesYours))
  await press(texts.share)
  await until(() => expect(page.querySelector('.danger')).toBeNull())
  expect(put.mock.calls.map(each => each.slice(0, 2))).toEqual([[HERE, {name: 'Tea timer', source: code('Tea timer', ' // better')}]])
})

it('lets whoever may not share here keep pasted code to themselves, in this chat', async () => {
  mayChange = false
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await paste(code('Cake'))
  expect(heading()).toBe(texts.askAdd('Cake'))
  expect(page.querySelectorAll<HTMLInputElement>('input[name=for-whom]')[1].checked).toBe(true)
  expect(page.textContent).toContain(texts.onlyIn('Garden club'))
  await press(texts.add)
  await until(() => expect(places('Cake')).toEqual([[[HERE], true]]))
  expect(put).not.toHaveBeenCalled()
})

it('never shows them the page for sharing, also not for code with the name of one that they have', async () => {
  mayChange = false
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await paste(code('Tea timer', ' // better'))
  await until(() => expect(page.textContent).toContain(texts.changedSince(texts.versionYouHave)))
  expect(heading()).toBe(texts.askUpdate('Tea timer'))
  expect(button(texts.share)).toBeUndefined()
  expect(page.textContent).toContain(texts.alsoAddedTo('Garden club'))
  await press(`${texts.update} ${texts.andAdd}`)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
  expect(new Set(extensions.own.list().map(({hash}) => hash))).toEqual(new Set([await hashOf(code('Tea timer', ' // better'))]))
  expect(put).not.toHaveBeenCalled()
})

it('adds pasted code along with an update of one that they have from another chat', async () => {
  mayChange = false
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  await open()
  await paste(code('Tea timer', ' // better'))
  await press(`${texts.update} ${texts.andAdd}`)
  await until(() => expect(places().filter(([, isOn]) => isOn)).toEqual(expect.arrayContaining([[[HERE], true], [[THERE], true]])))
  expect(extensions.own.versionsOf('Tea timer').map(({hash}) => hash)).toEqual([await hashOf(code('Tea timer', ' // better'))])
})

it('adds pasted code that they have elsewhere already, and what’s off there stays off', async () => {
  mayChange = false
  await mine('Tea timer', [THERE], 'tea')
  extensions.own.turnOff('tea')
  await open()
  await paste(TEA)
  await until(() => expect(page.textContent).toContain(`${texts.youHaveIt.on} ${texts.canAddItTo('Garden club')}`))
  await press(texts.add)
  await until(() => expect(places()).toEqual([[[THERE], false], [[HERE], true]]))
})

it('has nothing more to add for pasted code that works here already', async () => {
  mayChange = false
  await mine('Tea timer', null, 'tea')
  await open()
  await paste(TEA)
  await until(() => expect(page.textContent).toContain(texts.youHaveIt.on))
  await until(() => expect(page.textContent).not.toContain(texts.checkingChats))
  expect([page.textContent!.includes(texts.canAddItTo('Garden club')), page.textContent!.includes(texts.alsoAddedTo('Garden club')), button(texts.add)]).toEqual([false, false, undefined])
})

it('adds it here just for them in one press, and nobody is told', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  let done = () => {}
  const addIn = extensions.own.addIn
  vi.spyOn(extensions.own, 'addIn').mockImplementation(async (...about) => {
    await new Promise<void>(resolve => { done = resolve })
    await addIn(...about)
  })
  await press(JUST_ME)
  await until(() => expect([button(JUST_ME)!.textContent, button(JUST_ME)!.disabled, button(EVERYONE)!.disabled]).toEqual([texts.oneMoment, true, true]))
  done()
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
  await until(() => expect(justMine()).toEqual([`“Tea timer”${texts.turnOffHere}${texts.open}`]))
  expect([sheet(), put.mock.calls]).toEqual([null, []])
})

it('says why one couldn’t be added, and goes on saying it when the chat gets another one', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  vi.spyOn(extensions.own, 'addIn').mockRejectedValue(new Error('Your device is full.'))
  await press(JUST_ME)
  await until(() => expect(row()).toContain('Your device is full.'))
  let answer = () => {}
  look.mockImplementation(async (_, {eventId}) => {
    await new Promise<void>(resolve => { answer = resolve })
    return codeOf(eventId)
  })
  await meanwhile()
  expect(row(), 'while it’s read').toContain('Your device is full.')
  answer()
  await settle()
  expect(row()).toContain('Your device is full.')
})

it('adds one of another chat just for them, and it goes on there', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  await open()
  await press(JUST_ME)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('says before the press that another place ends updating without asking', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  await open()
  const says = texts.asksAgainIn('Balcony')
  expect(row()).not.toContain(says)
  vi.spyOn(extensions.own.ofRooms.taking, 'people').mockReturnValue(['@ann:x'])
  await draw()
  expect(row()).toContain(says)
})

it('says why it isn’t on, in the list and on the page after it', async () => {
  await mine('Tea timer', [THERE], 'tea')
  extensions.own.stop([extensions.own.keyOf('tea')])
  await open()
  const froze = texts.states.stuck
  expect(row()).toContain(froze)
  await press(EVERYONE)
  expect(sheet()!.textContent).toContain(froze)
})

const isUnseen = () => vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([])
it('shows the code before a yes if it came without asking and they haven’t looked', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  isUnseen()
  await open()
  await press(JUST_ME)
  await until(() => expect(sheet()!.textContent).toContain(texts.notLookedAt))
  expect(places(), 'not yet').toEqual([[[THERE], true]])
  expect(sheet()!.textContent).toContain(texts.askAddTo('Tea timer', 'Garden club'))
  await until(() => expect(sheet()!.querySelector('pre, .changes')).not.toBeNull())
  expect(sheet()!.querySelector('.danger')).not.toBeNull()
  await press(texts.add)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('shows that code before it goes to everyone, too', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  isUnseen()
  await open()
  await press(EVERYONE)
  await until(() => expect(sheet()!.querySelector('.danger')).not.toBeNull())
  expect(sheet()!.textContent).toContain(texts.notLookedAt)
  await until(() => expect(button(texts.share)!.disabled).toBe(false))
  expect([...sheet()!.querySelectorAll('figcaption')].filter(({textContent}) => textContent.startsWith(`${texts.code},`)), 'once').toHaveLength(1)
})

it('says that it updates theirs where they have another version, in the list and before the yes', async () => {
  await mine('Tea timer', [THERE], 'tea')
  const [one] = extensions.own.list()
  await open()
  await until(() => expect(row()).toContain('What Tea timer does.'))
  expect(row()).not.toContain(texts.updatesYours)
  vi.spyOn(extensions.own, 'placesOf').mockReturnValue([{...one, isOn: true}, {id: 'other', carried: null, rooms: [THERE], hash: 'other', isOn: true}])
  await draw()
  await until(() => expect(row()).toContain(texts.updatesYours))
  isUnseen()
  await draw()
  await press(JUST_ME)
  await until(() => expect(button(texts.add)).toBeDefined())
  expect(sheet()!.textContent).toContain(texts.updatesYours)
})

it('shows what’s sent before everyone gets it, and sends it with its pictures unless they say no', async () => {
  const picture = await pictureOf(new Uint8Array([1]))
  await extensions.own.put({name: 'Tea timer', source: TEA, rooms: null, from: ANN, pictures: [picture]}, 'tea')
  await open()
  await press(EVERYONE)
  expect(sheet()!.textContent).toContain(texts.askShare('Tea timer', 'Garden club'))
  await until(() => expect(sheet()!.textContent).toContain(texts.checkFirst))
  await until(() => expect(sheet()!.textContent).toContain(texts.sendPicturesAlong))
  expect(sheet()!.textContent).toContain(texts.theySeeYouNot('Ann'))
  expect(sheet()!.textContent).not.toContain(texts.worksOnlyPartly)
  expect(button(texts.showCode)).toBeDefined()
  expect(put).not.toHaveBeenCalled()
  await press(texts.share)
  await until(() => expect(sheet()).toBeNull())
  expect(location.hash, 'they’re there already').toBe('')
  expect(put.mock.calls[0].slice(0, 2)).toEqual([HERE, {name: 'Tea timer', source: TEA, pictures: [picture]}])
  expect(places(), 'theirs stays').toEqual([[null, true], [[HERE], true]])
})

it('stays on the page that they’re on when the chat gets another one, also with the same name, and keeps what went wrong', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await press(EVERYONE)
  put.mockRejectedValueOnce(new Error('The server doesn’t answer.'))
  await press(texts.share)
  await until(() => expect(sheet()!.textContent).toContain('The server doesn’t answer.'))
  await meanwhile()
  await meanwhile('Tea timer')
  expect(heading()).toBe(texts.askShare('Tea timer', 'Garden club'))
  expect(sheet()!.textContent).toContain('The server doesn’t answer.')
  await press(texts.back)
  await until(() => expect(sheet()!.textContent).not.toContain(texts.oneOfYours))
})

it('says what works only as one’s own, where the code has such a thing', async () => {
  await mine('Tea timer', [THERE], 'tea', code('Tea timer', '\nexport default ({overlaysFacet}) => overlaysFacet.of({id: \'x\'})'))
  await open()
  await press(EVERYONE)
  await until(() => expect(sheet()!.textContent).toContain(texts.worksOnlyPartly))
})

it('says once who may share here, and lets everybody else add it just for themselves', async () => {
  mayChange = false
  await mine('Tea timer', [THERE], 'tea')
  await mine('Colours', null, 'colours')
  await open()
  await until(() => expect(button(EVERYONE)).toBeUndefined())
  expect(sheet()!.textContent!.split(texts.onlySomeMayShare)).toHaveLength(2)
  expect(rows().map(each => each.querySelectorAll('button').length), 'on already').toEqual([1, 0])
  await press(JUST_ME)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('says on a device that doesn’t follow their list yet that some may be missing', async () => {
  await open()
  const link = () => [...sheet()!.querySelectorAll('a')].find(({textContent}) => textContent === texts.reviewAll)
  expect(link()).toBeUndefined()
  vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'list', revision: 1, items: []})
  await draw()
  expect(link()!.getAttribute('href')).toBe('#/screen/extensions')
  expect(sheet()!.textContent).toContain(texts.someMayBeMissing)
})

it('takes no tap for a moment when a row grows', async () => {
  let give: (pictures: readonly ExtensionPicture[]) => void = () => {}
  await mine('Tea timer', [THERE], 'tea')
  vi.spyOn(extensions.own, 'pictures').mockReturnValue(new Promise(resolve => { give = resolve }))
  await open()
  const list = sheet()!.querySelector('.add-here')!
  await until(() => expect(row()).toContain('What Tea timer does.'))
  passTime(SECOND_TAP_MS)
  list.removeAttribute('data-settling')
  give([await pictureOf(new Uint8Array([1]))])
  await until(() => expect(sheet()!.querySelector('.extension-pictures')).not.toBeNull())
  expect(list.hasAttribute('data-settling')).toBe(true)
})

it('asks first which version they want if they have two, under what they pressed, and there’s a way back', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  const [one] = extensions.own.list()
  const two = vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([one, {...one, id: 'other', hash: 'other', rooms: null}])
  const agree = vi.spyOn(extensions.own, 'agree').mockImplementation(async () => {
    two.mockReturnValue([one])
    await extensions.own.setRooms('tea', [THERE])
  })
  await press(EVERYONE)
  expect(heading()).toBe(texts.askShare('Tea timer', 'Garden club'))
  await press(texts.back)
  await press(JUST_ME)
  expect(heading()).toBe(texts.askAddTo('Tea timer', 'Garden club'))
  expect(sheet()!.textContent).toContain(texts.askWhichVersion(2))
  expect(button(texts.add)).toBeUndefined()
  await press(texts.yourVersionIn('Balcony'))
  await press(texts.add)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
  expect(agree).toHaveBeenCalledExactlyOnceWith('tea', one.hash)
})

it('goes on with the one that’s left if the one they chose has no place of its own any more', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  const [left] = extensions.own.list()
  const versions = vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([{...left, hash: 'other', rooms: null}, {...left, id: 'narrow'}])
  vi.spyOn(extensions.own, 'agree').mockImplementation(async () => void versions.mockReturnValue([left]))
  await press(JUST_ME)
  await press(texts.yourVersionIn('Balcony'))
  await press(texts.add)
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('gets code that isn’t on this device first, and a large one only on a press, with a way back meanwhile', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  vi.spyOn(extensions.own, 'code').mockResolvedValue(null)
  const ask = vi.spyOn(extensions.own, 'codeAsked').mockRejectedValueOnce(new Larger(12_000_000)).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(TEA)
  await open()
  await press(JUST_ME)
  await until(() => expect(sheet()!.textContent).toContain('Its code is 12 MB.'))
  expect(heading()).toBe(texts.askAddTo('Tea timer', 'Garden club'))
  await press(texts.download)
  await until(() => expect(sheet()!.textContent).toContain(texts.loadingCode))
  await press(texts.back)
  await press(JUST_ME)
  await press(texts.add)
  expect(ask.mock.calls.map(([, following]) => following!.most)).toEqual([expect.any(Number), 12_000_000, expect.any(Number)])
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('asks Claude about this chat, for those whom Claude listens to', async () => {
  await open()
  expect(button(texts.askClaudeToMake)).toBeUndefined()
  vi.spyOn(workshop, 'where').mockReturnValue('in')
  const pick = vi.spyOn(pointing, 'pick')
  await act(async () => root.render(null))
  await open()
  await press(texts.askClaudeToMake)
  expect(pick).toHaveBeenCalledExactlyOnceWith(page.querySelector('.room'))
  expect(sheet()).toBeNull()
})

it('opens the code of the chat’s one for editing only once it’s there', async () => {
  const {promise, resolve} = Promise.withResolvers<ExtensionCode>()
  load.mockReturnValue(promise)
  look.mockReturnValue(promise)
  const extension = post(HERE, 'tea', TEA)
  extensions.follow(HERE, has[HERE])
  chat = makeChat()
  await draw()
  await until(() => expect(button(texts.editCode)?.disabled).toBe(true))
  resolve(await codeOf(extension.eventId))
  await press(texts.editCode)
  expect(page.querySelector('textarea')!.value).toBe(TEA)
})

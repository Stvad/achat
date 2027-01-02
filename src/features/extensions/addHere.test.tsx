import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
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

// Adding an extension on a chat's page, from those that the person has.

const [HERE, THERE] = ['!here:x', '!there:x']
const NAMES: Record<string, string> = {[HERE]: 'Garden club', [THERE]: 'Balcony'}
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Panel}] = runtime.read(panelsFacet)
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
const makeChat = () => standIn({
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
const button = (name: string) => [...(sheet() ?? page).querySelectorAll<HTMLButtonElement>('button')].find(({textContent}) => textContent?.startsWith(name))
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
const open = async () => {
  extensions.follow(HERE, has[HERE])
  const chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><div className="room"><Panel roomId={HERE} argument={null} onClose={() => {}} /></div></AppProvider>))
  await press('Add an extension')
  await until(() => expect(sheet()!.textContent).toContain('Something new'))
}
const rows = () => [...sheet()!.querySelectorAll('.actions')].at(0)!.querySelectorAll('button')
const justMine = () => [...page.querySelectorAll('section')].map(({textContent}) => textContent!).filter(text => text.includes('Just for you.'))
/** Where each of theirs is, and whether it's on. */
const places = (name = 'Tea timer') => extensions.own.placesOf(name).map(({rooms, isOn}) => [rooms, isOn])

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  stopClock()
  localStorage.clear()
  vi.clearAllMocks()
  look.mockImplementation(async (_, {eventId}) => codeOf(eventId))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ;[has, sources, mayChange] = [{[HERE]: [], [THERE]: []}, {}, true]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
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
  expect(sheet()!.getAttribute('aria-label')).toBe('Add an extension to “Garden club”')
  await until(() => expect([...rows()].map(({textContent}) => textContent)).toEqual([
    'Tea timerWhat Tea timer does.On in Balcony.', 'ColoursWhat Colours does.On for you already. Share it with everyone here?', 'Big photosWhat Big photos does.Off.', 'Seed counterWhat Seed counter does.On in Balcony.',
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
  expect([...rows()].map(({firstChild}) => firstChild!.textContent)).toEqual(['Colours'])
})

it('has only something new for whoever has none', async () => {
  await open()
  expect(sheet()!.textContent).not.toContain('One of yours')
  await press('Paste code or choose a file')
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
  await until(() => expect(justMine()).toEqual(['“Tea timer”Just for you.Open', '“Colours”Just for you.Open']))
  expect(page.querySelector('.where a')!.getAttribute('href')).toBe('#/screen/extensions')
})

const paste = async (source: string) => {
  await press('Paste code or choose a file')
  await act(async () => {
    const field = page.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, source)
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await press('Next')
}
const heading = () => page.querySelector('h3')!.textContent
it('begins with everyone here for pasted code that they don’t have, and they can keep it to themselves', async () => {
  await open()
  await paste(TEA)
  expect(heading()).toBe('Add “Tea timer”?')
  await until(() => expect(page.textContent).toContain('The chat gets a message. Each person decides whether to turn it on.'))
  expect(page.textContent).toContain('Everyone in Garden club')
  passTime(SECOND_TAP_MS)
  await act(async () => page.querySelectorAll<HTMLInputElement>('input[name=for-whom]')[1].click())
  await press('Add')
  await until(() => expect(justMine()).toEqual(['“Tea timer”Just for you.Open']))
  expect([places(), put.mock.calls]).toEqual([[[[HERE], true]], []])
})

it('shares pasted code with this chat, also if they have one with its name only elsewhere', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await paste(code('Tea timer', ' // better'))
  expect(heading()).toBe('Share “Tea timer” with “Garden club”?')
  await until(() => expect(page.textContent).toContain('This updates yours, wherever you have it.'))
  await press('Share')
  await until(() => expect(page.querySelector('.danger')).toBeNull())
  expect(put.mock.calls.map(each => each.slice(0, 2))).toEqual([[HERE, {name: 'Tea timer', source: code('Tea timer', ' // better')}]])
})

it('adds it here just for them in one press, and nobody is told', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  await press('Tea timer')
  expect(sheet()!.textContent).toContain('Who should have “Tea timer” in “Garden club”?')
  expect(sheet()!.textContent).toContain('You’ve said yes to this code before, so there’s nothing new to read.')
  await press('Just me')
  await until(() => expect(places()).toEqual([[[THERE, HERE], true]]))
  await until(() => expect(justMine()).toEqual(['“Tea timer”Just for you.Open']))
  expect([sheet(), put.mock.calls]).toEqual([null, []])
})

it('adds one of another chat just for them, and it goes on there', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  await open()
  await press('Tea timer')
  await press('Just me')
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('shows the code before a yes if it came without asking and they haven’t looked', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([])
  await open()
  await press('Tea timer')
  expect(sheet()!.textContent).not.toContain('You’ve said yes')
  await press('Just me')
  expect(places(), 'not yet').toEqual([[[THERE], true]])
  expect(sheet()!.textContent).toContain('Add “Tea timer” to “Garden club”?')
  await until(() => expect(sheet()!.querySelector('pre, .changes')).not.toBeNull())
  expect(sheet()!.querySelector('.danger')).not.toBeNull()
  await press('Add')
  await until(() => expect(places()).toEqual([[[THERE], true], [[HERE], true]]))
})

it('shows that code before it goes to everyone, too', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([])
  await open()
  await press('Tea timer')
  await press('Everyone here')
  await until(() => expect(sheet()!.querySelector('.danger')).not.toBeNull())
  expect(sheet()!.textContent).toContain('You haven’t looked at this version yet.')
})

it('shows what’s sent before everyone gets it, and sends it with its pictures unless they say no', async () => {
  const picture = await pictureOf(new Uint8Array([1]))
  await extensions.own.put({name: 'Tea timer', source: TEA, rooms: null, from: ANN, pictures: [picture]}, 'tea')
  await open()
  await press('Tea timer')
  expect(sheet()!.textContent).toContain('Share “Tea timer” with “Garden club”?')
  await until(() => expect(sheet()!.textContent).toContain('Check the code first. It can contain private things'))
  await until(() => expect(sheet()!.textContent).toContain('Send the pictures along'))
  expect(sheet()!.textContent).toContain('They’ll see that you shared it, but not that it came from Ann.')
  expect(button('Show code')).toBeDefined()
  expect(put).not.toHaveBeenCalled()
  await press('Share')
  await until(() => expect(sheet()).toBeNull())
  expect(location.hash, 'they’re there already').toBe('')
  expect(put.mock.calls[0].slice(0, 2)).toEqual([HERE, {name: 'Tea timer', source: TEA, pictures: [picture]}])
  expect(places(), 'theirs stays').toEqual([[null, true], [[HERE], true]])
})

it('says who may share here, and lets everybody else add it just for themselves', async () => {
  mayChange = false
  await mine('Tea timer', [THERE], 'tea')
  await mine('Colours', null, 'colours')
  await open()
  await until(() => expect(rows()).toHaveLength(2))
  const only = 'Only people whose role allows it can share extensions here.'
  expect([button('Colours')!.disabled, button('Colours')!.textContent!.endsWith(only), button('Paste code')!.disabled, button('Paste code')!.textContent!.endsWith(only)]).toEqual([true, true, true, true])
  await press('Tea timer')
  expect([button('Everyone here')!.disabled, button('Everyone here')!.textContent]).toEqual([true, `Everyone here${only}`])
  await press('Just me')
  await until(() => expect(places()).toEqual([[[THERE, HERE], true]]))
})

it('asks first which version they want if they have two', async () => {
  await mine('Tea timer', [THERE], 'tea')
  await open()
  const [one] = extensions.own.list()
  const two = vi.spyOn(extensions.own, 'versionsOf').mockReturnValue([one, {...one, id: 'other', hash: 'other', rooms: null}])
  const agree = vi.spyOn(extensions.own, 'agree').mockImplementation(async () => {
    two.mockReturnValue([one])
    await extensions.own.setRooms('tea', [THERE])
  })
  await press('Tea timer')
  expect(sheet()!.textContent).toContain('You have two versions of this. Which one do you want?')
  expect(button('Just me')).toBeUndefined()
  await press('Yours in Balcony')
  await until(() => expect(button('Just me')).toBeDefined())
  expect(agree).toHaveBeenCalledExactlyOnceWith('tea', one.hash)
  await press('Just me')
  await until(() => expect(places()).toEqual([[[THERE, HERE], true]]))
})

it('gets code that isn’t on this device first, and a large one only on a press', async () => {
  await extensions.turnOn(THERE, post(THERE, 'tea', TEA), TEA)
  vi.spyOn(extensions.own, 'code').mockResolvedValue(null)
  const ask = vi.spyOn(extensions.own, 'codeAsked').mockRejectedValueOnce(new Larger(12_000_000)).mockResolvedValue(TEA)
  await open()
  await press('Tea timer')
  await until(() => expect(sheet()!.textContent).toContain('Its code is 12 MB.'))
  expect(button('Just me')!.disabled).toBe(true)
  await press('Download')
  await until(() => expect(button('Just me')!.disabled).toBe(false))
  expect(ask.mock.calls.map(([, following]) => following!.most)).toEqual([expect.any(Number), 12_000_000])
})

it('asks Claude about this chat, for those whom Claude listens to', async () => {
  await open()
  expect(button('Ask Claude to make one')).toBeUndefined()
  vi.spyOn(workshop, 'where').mockReturnValue('in')
  const pick = vi.spyOn(pointing, 'pick')
  await act(async () => root.render(null))
  await open()
  await press('Ask Claude to make one')
  expect(pick).toHaveBeenCalledExactlyOnceWith(page.querySelector('.room'))
  expect(sheet()).toBeNull()
})

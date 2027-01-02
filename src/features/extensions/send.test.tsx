import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Following, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {startTapping} from '@/app/settled.testing'
import {Send} from './Send'
import * as texts from './texts'

const CODE = '/** @name Quiet */\nexport default () => []'
let page: HTMLElement
let root: Root
const sent = vi.fn(async (_roomId: string, _text: {body: string}) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const sentFile = vi.fn(async (_roomId: string, _extension: {source: string; words: string}, _following?: Following) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const closed = vi.fn()
let clock: ReturnType<typeof startTapping>
let rooms: {id: string; name: string; encrypted: boolean | null; replaced?: boolean}[]
const listeners = new Set<() => void>()
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent?.includes(name))
const tap = (name: string) => clock.tap(button(name))
const press = async (name: string) => {
  await clock.pass(1000)
  await tap(name)
}
let version = 0
const changed = () => act(async () => { version++; listeners.forEach(listener => listener()) })
const show = async (load: () => Promise<string | null>) => {
  const all = () => rooms.map(room => ({lastActivity: 1, unread: 0, preview: '', picture: null, ...room})) as unknown as RoomSummary[]
  let known = {version: -1, rooms: all()}
  const chat = standIn({
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) }, version: () => version, sendText: sent, extensionFiles: {send: sentFile},
    rooms: () => (known.version === version ? known : known = {version, rooms: all()}).rooms, room: (id: string) => chat.rooms().find(room => room.id === id) ?? null,
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Send name="Quiet" pictures={[]} load={load} onClose={closed} /></AppProvider>))
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  clock = startTapping()
  rooms = [{id: '!ann:x', name: 'Ann', encrypted: true}, {id: '!open:x', name: 'Open', encrypted: false}]
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  location.hash = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('sends exactly what it showed, and only once somebody said so', async () => {
  const load = vi.fn(async () => CODE)
  await show(load)
  await press('Ann')
  const shown = page.querySelector('pre')!.textContent
  expect(shown).toContain(CODE)
  expect(page.textContent).toContain('This is sent to “Ann”, and nothing else. Everyone there can read it.')
  await press(texts.anotherChat)
  await press('Open')
  expect(page.textContent).toContain('It isn’t encrypted')
  expect(sent).not.toHaveBeenCalled()
  load.mockResolvedValue(`${CODE} // changed on another device`)
  await press(texts.send)
  expect(sent.mock.calls).toEqual([['!open:x', {body: shown}]])
  expect(closed).toHaveBeenCalledOnce()
  expect(decodeURIComponent(location.hash)).toContain('!open:x')
})

it.each([['isn’t on this device', null, texts.noCodeYet], ['has no name', 'export default 1', texts.codeNeedsName], ['is longer than achat takes', `${CODE}\n//${'x'.repeat(50_000_000)}`, 'too large: 50.1 MB']])('says so if its code %s, and sends nothing', async (_, source, why) => {
  await show(async () => source)
  await press('Ann')
  expect(page.querySelector('[role=alert]')!.textContent).toContain(why)
  expect(page.querySelector<HTMLButtonElement>('button.primary')!.disabled).toBe(true)
})

it('sends nothing that nobody has read, for a double tap on a conversation, and picks none for one before', async () => {
  await show(async () => CODE)
  await tap('Ann')
  expect(button(texts.anotherChat), 'the sheet has only just opened').toBeUndefined()
  await press('Ann')
  await clock.pass(150)
  await tap(texts.send)
  expect(sent).not.toHaveBeenCalled()
  await press(texts.anotherChat)
  await clock.pass(150)
  await tap('Open')
  expect(button(texts.anotherChat)).toBeUndefined()
})

it('leaves alone what lies under “Send” once it’s done, for the second half of a double tap', async () => {
  await show(async () => CODE)
  const under = document.body.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  under.addEventListener('click', pressed)
  await press('Ann')
  await press(texts.send)
  await clock.pass(150)
  await clock.tap(under)
  expect([sent.mock.calls.length, pressed.mock.calls.length]).toEqual([1, 0])
  await clock.pass(500)
  await clock.tap(under)
  expect(pressed).toHaveBeenCalledOnce()
  under.remove()
})

it('says which of two with the same name it is, that nobody knows whether it’s encrypted, and lets no name change the rest', async () => {
  rooms = [{id: '!ann:x', name: 'Ann', encrypted: null}, {id: '!other:x', name: 'Ann', encrypted: true}, {id: '!odd:x', name: 'Odd\u202e', encrypted: false}]
  const caption = () => page.querySelector('figcaption')!.textContent
  await show(async () => CODE)
  await press('Ann')
  expect(caption()).toBe('This is sent to “Ann (!ann:x)”, and nothing else. achat doesn’t know yet whether it’s encrypted. If it isn’t, everyone there and its server can read it.')
  await press(texts.anotherChat)
  await press('Odd')
  expect(caption()).toContain('“OddU+202E”')
})

it.each([['left', () => rooms.filter(({id}) => id !== '!ann:x')], ['replaced', () => rooms.map(room => ({...room, replaced: true}))]])('sends nothing to a conversation that was %s meanwhile, and says why', async (_, after) => {
  await show(async () => CODE)
  await press('Ann')
  rooms = after()
  await changed()
  expect(page.querySelector('[role=alert]')!.textContent).toBe(texts.cannotSendThere)
  await press(texts.send)
  expect(sent).not.toHaveBeenCalled()
})

it('begins at the top, however far down the list the conversation was', async () => {
  await show(async () => CODE)
  const sheet = page.querySelector('dialog')!
  sheet.scrollTop = 500
  await press('Ann')
  expect(sheet.scrollTop).toBe(0)
})

it('goes without formatting if both don’t fit', async () => {
  await show(async () => `${CODE}\n//${'"'.repeat(8000)}`)
  await press('Ann')
  await press(texts.send)
  expect(sent.mock.calls).toEqual([[expect.any(String), {body: expect.stringContaining('""'), plain: true}]])
})

it.each([['long', 'x'.repeat(50_000)], ['full of what takes more room', '"'.repeat(25_000)]])('sends code that’s %s as a file, and shows all of that too', async (_, more) => {
  const source = `${CODE}\n//${more}`
  await show(async () => source)
  await press('Ann')
  const [words, code] = [...page.querySelectorAll('pre')].map(({textContent}) => textContent)
  expect([words, code]).toEqual([texts.forAchat('Quiet'), source])
  expect(page.textContent).toContain(`${texts.fileAlong}, ${texts.lines(3)}`)
  await press(texts.send)
  expect(sentFile.mock.calls).toEqual([['!ann:x', {words, source}, expect.objectContaining({signal: expect.any(AbortSignal)})]])
  expect(sent).not.toHaveBeenCalled()
})

it('sends nothing any more if it’s closed while a long one is on its way, and leads nowhere', async () => {
  const upload = Promise.withResolvers<void>()
  let signal!: AbortSignal
  sentFile.mockImplementation((_roomId, _extension, following) => {
    signal = following!.signal!
    return upload.promise.then(() => signal.throwIfAborted())
  })
  await show(async () => `${CODE}\n//${'x'.repeat(50_000)}`)
  await press('Ann')
  await press(texts.send)
  await act(async () => sentFile.mock.lastCall![2]!.onProgress!(1_000_000, 48_000_000))
  expect(button(texts.cancel)).toBeDefined()
  const before = [signal.aborted, location.hash]
  await act(async () => root.render(null))
  expect(signal.aborted).toBe(true)
  await act(async () => upload.resolve())
  expect([before, location.hash, closed.mock.calls]).toEqual([[false, before[1]], before[1], []])
})

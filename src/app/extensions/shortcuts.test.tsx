import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from '../context'
import {mainShortcutsFacet, actionsFacet, shortcutsFacet, type MainShortcutPlace, type Shortcut} from '../extensionPoints'
import {roomHref} from '../route'
import {showCombination, useShortcuts} from '../shortcuts'
import {createGuard} from './guard'
import {bring, type Extension} from './offer'
import {createExtensions} from './running'

// What extensions of rooms can do with keys. How keys find their shortcut is in src/app/shortcuts/bind.test.ts.

const ROOM = '!a:x'
const sent = vi.fn(async () => {})
const chat = {
  subscribe: () => () => {}, version: () => 0, sendText: sent, messages: () => [], rooms: () => [{id: ROOM}, {id: '!b:x'}], room: () => null, ready: () => true,
  media: async () => new Blob(), reactions: {canReact: () => true, toggle: async () => {}}, people: {me: '@me:x', inRoom: async () => [], watch: () => () => {}},
  drafts: createDevice().reopen(),
} as unknown as ChatApi
const place = (over: object = {}) => ({
  chat, wholeChat: chat, rooms: [ROOM, '!b:x'], roomId: ROOM, threadId: null, message: null, writing: null, open: () => {}, show: () => {}, compose: () => {}, write: () => {}, ...over,
}) as unknown as MainShortcutPlace

const wave = {id: 'wave', label: 'Wave', keys: 'Mod+Y', run: () => {}}
const brought = (extension: Extension) => bring(extension, 'room', createGuard({onlyIn: ROOM, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), () => {})
const shortcutOf = (more: object) => brought(({shortcutsFacet}) => shortcutsFacet.of({...wave, ...more} as Shortcut)).contributions[0].value as Shortcut

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  sent.mockClear()
})
afterEach(() => vi.restoreAllMocks())

it('gives a shortcut its own conversation and nothing of the others', async () => {
  const run = vi.fn()
  const applies = vi.fn(() => 1)
  const shortcut = shortcutOf({applies, run})
  expect(shortcut.applies!(place())).toBe(true)
  await shortcut.run(place())
  for (const [given] of [...run.mock.calls, ...applies.mock.calls] as unknown as [MainShortcutPlace][]) {
    expect(Object.keys(given).sort()).toEqual(['chat', 'compose', 'message', 'open', 'roomId', 'show', 'threadId', 'write', 'writing'])
    expect(given.chat.rooms().map(({id}) => id)).toEqual([ROOM])
  }
})

it('sends while its keys do something, and never when it’s only asked', async () => {
  const send = ({chat}: {chat: ChatApi}) => chat.sendText(ROOM, {body: 'hello'})
  const shortcut = shortcutOf({applies: (at: {chat: ChatApi}) => { void send(at).catch(() => {}); return true }, run: send})
  shortcut.applies!(place())
  expect(sent).not.toHaveBeenCalled()
  await shortcut.run(place())
  expect(sent.mock.calls).toEqual([[ROOM, {body: 'hello'}]])
})

it('says that it was the extension when its keys didn’t work', async () => {
  await expect(shortcutOf({run: () => { throw new Error('oops') }}).run(place())).rejects.toThrow(/comes from an extension.*oops/)
})

it('guards what it opens', async () => {
  const show = vi.fn()
  await shortcutOf({run: ({show}: MainShortcutPlace) => show({label: 'Mine', Component: () => null})}).run(place({show}))
  expect(show).toHaveBeenCalledTimes(1)
  await expect(shortcutOf({run: ({show}: MainShortcutPlace) => show({label: 'Mine', Component: 5 as never})}).run(place({show}))).rejects.toThrow(/function/)
  expect(show).toHaveBeenCalledTimes(1)
})

it.each([
  ['keys', 'Cmd+K'], ['keys', 5], ['keys', ['Mod+Y', null]], ['where', 'everywhere'], ['group', 'Mine'], ['listed', false],
])('isn’t started with a shortcut that has the wrong %s: %j', (part, wrong) => {
  expect(() => shortcutOf({[part]: wrong})).toThrow(part)
})

it('goes by the keys it had at the start, whatever becomes of them', () => {
  const keys = ['Mod+Y']
  const shortcut = shortcutOf({keys})
  keys.push('oops')
  expect(shortcut.keys).toEqual(['Mod+Y'])
})

it('can’t add one of those for getting around', () => {
  expect(() => brought(({mainShortcutsFacet}) => mainShortcutsFacet.of(wave))).toThrow('No extension can use mainShortcutsFacet')
})

it('changes, moves and takes away what achat has, in its room and nowhere else', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('caches', {open: async () => ({put: async () => {}, match: async () => undefined, delete: async () => true})})
  const runtime = resolveFacetRuntimeSync([
    mainShortcutsFacet.of({...wave, id: 'jump', label: 'Jump', keys: 'F2'}),
    ...['bold', 'italic', 'files'].map((id, i) => shortcutsFacet.of({...wave, id, label: id, keys: `F${i + 3}`})),
    ...['edit', 'copy'].map(id => actionsFacet.of({about: 'message', id, label: id, keys: id[0], run: () => {}})),
  ])
  const extension: Extension = ({shortcutsFacet, actionsFacet, shortcutKeysFacet, change}) => [
    actionsFacet.of({about: 'message', id: 'thank', label: 'thank', keys: 'w', run: () => {}}),
    change(shortcutsFacet, 'bold', bold => ({...bold, label: 'fat'})), change(shortcutsFacet, 'italic', () => null), change(actionsFacet, 'copy', () => null),
    shortcutKeysFacet.of({id: 'files', keys: 'F9'}), shortcutKeysFacet.of({id: 'jump', keys: []}), shortcutKeysFacet.of({id: 'edit', keys: []}),
  ]
  const extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: extension})})
  const one = {id: 'one', eventId: '$1', addedBy: '@bob:x'}
  extensions.follow(ROOM, [one])
  await extensions.turnOn(ROOM, one, 'code')
  await vi.waitFor(() => expect(extensions.state(ROOM, one)).toEqual({kind: 'on', problems: []}))

  let all: string[] = []
  const Reader = () => {
    const shortcuts = useShortcuts()
    all = shortcuts.map(({label, ofRoom, combinations}) => `${label}: ${combinations.map(each => showCombination(each, false)).join()}${ofRoom ? ' (room)' : ''}`).sort()
    return null
  }
  const root = createRoot(document.createElement('div'))
  const listIn = async (roomId: string) => {
    location.hash = roomHref(roomId)
    await act(async () => root.render(<AppProvider key={roomId} chat={chat} runtime={runtime} extensions={extensions}><Reader /></AppProvider>))
    return all
  }
  expect(await listIn(ROOM)).toEqual(['Jump: F2', 'edit: ', 'fat: F3 (room)', 'files: F9', 'thank: W (room)'])
  expect(await listIn('!b:x')).toEqual(['Jump: F2', 'bold: F3', 'copy: C', 'edit: E', 'files: F5', 'italic: F4'])
  await act(async () => root.unmount())
  extensions.dispose()
  vi.unstubAllGlobals()
})

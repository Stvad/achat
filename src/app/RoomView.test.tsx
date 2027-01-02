import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {peopleFeature} from '@/features/people'
import {AppProvider} from './context'
import {panelsFacet, roomLinesFacet} from './extensionPoints'
import type {Extensions} from './extensions/running'
import {RoomView} from './RoomView'
import {arrivedHref, goExactly, panelHref, readRoute, roomHref, threadHref, writeHref} from './route'
import {takeFocus} from './shortcuts/focus'

vi.mock('./Conversation', () => ({Conversation: ({covered, textBox = true}: {covered: boolean; textBox?: boolean}) => <i data-covered={covered}>{textBox && <span className="composer"><textarea /></span>}</i>}))
let isBeside: boolean
vi.mock('./beside', () => ({useRoomBeside: () => isBeside, hasRoomBeside: () => isBeside}))

let page: HTMLElement
let root: Root
beforeEach(() => {
  isBeside = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

const nothing = () => () => {}
/** The rooms whose people are being watched, for who isn't who was verified any more. */
const watched: string[] = []
const watch = (roomId: string) => {
  watched.push(roomId)
  return () => { watched.splice(watched.indexOf(roomId), 1) }
}
/** One under another, and two under each other, which could never be closed. */
const PAGES = [['photo', 'list'], ['list'], ['one', 'other'], ['other', 'one']].map(([id, under]) => panelsFacet.of({id, title: `The ${id}`, under, Component: () => null}))
const extensions = {subscribe: nothing, version: () => 0, follow: nothing} as unknown as Extensions
const show = async (of: Partial<RoomSummary>, {threadId = null, panel = null, argument = null, of: isIn = async () => null, isAlone = false}: {isAlone?: boolean; threadId?: string | null; panel?: string | null; argument?: string | null; of?: ChatApi['threads']['of']} = {}) => {
  const room = {id: '!r', name: 'Garden', topic: '', picture: null, personId: null, invited: false, notify: 'all', ...of} as RoomSummary
  const chat = standIn({
    subscribe: nothing, room: () => room, rooms: () => [room], roomExtensions: {open: nothing, list: () => []}, identities: {watch, isAloneWith: () => isAlone, of: () => ({trust: 'verified', unconfirmed: []})},
    threads: {here: null, of: isIn, in: () => ({...chat})}, people: {watch: nothing, inRoom: async () => [], banned: async () => []},
    roomSettings: {allowed: async () => ({change: false, invite: false, unban: () => false})},
    replaced: {by: () => null, before: () => null},
    joining: {invitation: async () => ({from: null, known: false})},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...peopleFeature, roomLinesFacet.of({id: 'line', Component: () => <p>a line</p>}), ...PAGES])} extensions={extensions}><RoomView around={null} roomId="!r" threadId={threadId} isThreadInstead={false} panel={panel} argument={argument} /></AppProvider>))
}
const headers = () => [...page.querySelectorAll('header')].map(header => header.textContent)
/** With the sign that stands beside it, if any. */
const name = () => page.querySelector('header h2')!.textContent
const linkWith = (words: string, within: Element) => [...within.querySelectorAll('header a')].find(({textContent}) => textContent?.includes(words))?.getAttribute('href')
const about = () => [...page.querySelectorAll('.room-details .about p')].map(({textContent}) => textContent)

it('warns in the header of a chat that isn’t encrypted, and leads to what that means', async () => {
  await show({encrypted: false})
  expect(linkWith('Not encrypted', page)).toBe(panelHref('!r', 'about'))
})

it('watches the people of an open chat, but not of an invitation, where nobody can be written to yet', async () => {
  await show({invited: true})
  expect(watched).toEqual([])
  await show({})
  expect(watched).toEqual(['!r'])
  await act(async () => root.render(null))
  expect(watched).toEqual([])
})

it('says nothing there when the chat is encrypted', async () => {
  await show({encrypted: true})
  expect(name()).toBe('Garden')
})

it('says only that it isn’t sure while it isn’t known', async () => {
  await show({encrypted: null})
  expect(headers()[0]).toContain('May not be encrypted')
})

it('warns on an invitation, too, but only when it’s known', async () => {
  await show({encrypted: false, invited: true})
  expect(headers()[0]).toContain('Not encrypted')
  await show({encrypted: null, invited: true})
  expect(name()).toBe('Garden')
})

it('keeps signs that look like those for trust out of the name beside it', async () => {
  await show({encrypted: false, name: 'Garden 🔒'})
  expect(headers()[0]).not.toContain('🔒')
})

it('has a shield for somebody verified only while nobody else is in the chat', async () => {
  const shield = () => page.querySelector('header [aria-label=Verified]')
  await show({encrypted: true, personId: '@bea:x'})
  expect(shield()).toBeNull()
  await show({encrypted: true, personId: '@bea:x'}, {isAlone: true})
  expect(shield()).not.toBeNull()
})

it('warns in a thread that covers the chat’s own header, too', async () => {
  await show({encrypted: false}, {threadId: '$t'})
  expect(linkWith('Not encrypted', page.querySelector('.thread')!)).toBe(panelHref('!r', 'about', undefined, '$t'))
})

it('doesn’t say it twice when both are in sight', async () => {
  isBeside = true
  await show({encrypted: false}, {threadId: '$t'})
  expect(headers().filter(header => header?.includes('Not encrypted'))).toHaveLength(1)
})

it.each([
  ['is encrypted', true, /^Encrypted: /],
  ['isn’t', false, /^Not encrypted: /],
  ['isn’t known to be', null, /isn’t known yet/],
])('says on the page about the chat what it means that it %s', async (_, encrypted, words) => {
  await show({encrypted}, {panel: 'about'})
  expect(about()).toEqual([expect.stringMatching(words)])
})

/** Which conversations are covered, and whether the page about the room is beside them. */
const layout = () => ({
  covered: [...page.querySelectorAll<HTMLElement>('[data-covered]')].map(({dataset}) => dataset.covered === 'true'),
  isBeside: page.querySelector('[data-beside] > .panel.beside') !== null,
  isThreadInert: page.querySelector('.thread')?.hasAttribute('inert') ?? null,
})
it('a room under a thread is covered, so nothing in it counts as read, but not beside one', async () => {
  await show({}, {threadId: '$t'})
  expect(layout().covered).toEqual([true, false])
  isBeside = true
  await show({}, {threadId: '$t'})
  expect(layout().covered).toEqual([false, false])
})
it('puts a page about the room beside the conversation where there’s space, in the place of a thread', async () => {
  await show({}, {panel: 'about'})
  expect(layout()).toEqual({covered: [true], isBeside: false, isThreadInert: null})
  isBeside = true
  await show({}, {panel: 'about'})
  expect(layout()).toEqual({covered: [false], isBeside: true, isThreadInert: null})
  expect(page.querySelector<HTMLElement>('.panel.beside')!.dataset.panel, 'or what’s typed goes nowhere (`isChatInSight`)').toBe('about')
  await show({}, {panel: 'about', threadId: '$t'})
  expect(layout()).toEqual({covered: [false, true], isBeside: true, isThreadInert: true})
  await show({}, {panel: 'photo', threadId: '$t'})
  expect(layout(), 'what doesn’t ask for it covers both').toEqual({covered: [true, true], isBeside: false, isThreadInert: false})
})
it('has the conversation in the place of an invitation once the person is in it', async () => {
  const shown = () => [[...page.querySelectorAll('button')].some(({textContent}) => textContent === 'Accept'), layout().covered.length]
  await show({invited: true})
  expect(shown()).toEqual([true, 0])
  await show({})
  expect(shown()).toEqual([false, 1])
})
it.each([[true, 1, 20], [false, 2, 220]])('with space beside the chat (%s), what opens there from a link in the header gets no second tap', async (hasSpace, heard, clientX) => {
  isBeside = hasSpace
  await show({})
  const hears = vi.fn()
  page.addEventListener('click', hears)
  const tap = () => act(async () => void page.querySelector('.conversation header h2 a')!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX, clientY: 30})))
  await tap()
  await tap()
  expect(hears).toHaveBeenCalledTimes(heard)
})

it('has lines under the header, but not for an invitation', async () => {
  await show({})
  expect(page.querySelector('.conversation header + p')?.textContent).toBe('a line')
  await show({invited: true})
  expect(page.textContent).not.toContain('a line')
})

it.each([['photo', 'Back to The list'], ['list', 'Back to the conversation'], ['one', 'Back to the conversation']])('says where the button of %s leads: %s', async (panel, label) => {
  await show({}, {panel})
  expect(page.querySelector('.panel .back')!.getAttribute('aria-label')).toBe(label)
})

it.each([
  ['the room, as is known', writeHref('!r', null, '$e'), '$t', roomHref('!r'), true],
  ['the thread that’s known', writeHref('!r', '$t', '$e'), null, threadHref('!r', '$t'), true],
  ['the thread it finds', writeHref('!r', undefined, '$e'), '$t', threadHref('!r', '$t'), true],
  ['the room, if it finds that it’s there', writeHref('!r', undefined, '$e'), null, roomHref('!r'), true],
  ['the room without the cursor, if it can’t find out: what’s written could be for a thread', writeHref('!r', undefined, '$e'), undefined, roomHref('!r'), false],
  ['where a message arrived, also without it', arrivedHref('!r', '$e'), '$t', threadHref('!r', '$t'), false],
  ['the thread that’s known, without asking where the message is', `${threadHref('!r', '$t')}/arrived/%24e`, undefined, threadHref('!r', '$t'), false],
])('leads to %s', async (_, href, isIn, to, hasCursor) => {
  takeFocus()
  location.hash = href
  await show({}, {...readRoute(href), of: async () => isIn})
  await vi.waitFor(() => expect(location.hash).toBe(to))
  expect(takeFocus() || !!document.activeElement?.matches('textarea')).toBe(hasCursor)
})

it.each([
  ['in the thread on a computer', '(any)', '.conversation', 'thread'],
  ['nowhere if only fingers are used, or a phone’s keyboard would come up', '(pointer: coarse)', '.conversation', null],
  ['still in the thread if it was there', '(pointer: coarse)', '.thread', 'thread'],
])('after a tap that leads to a thread beside its room, the cursor is %s', async (_, has, from, cursor) => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === has, addEventListener: () => {}, removeEventListener: () => {}}))
  isBeside = true
  const at = threadHref('!r', '$t')
  goExactly(at)
  await show({}, readRoute(at))
  page.querySelector<HTMLElement>(`${from} textarea`)!.focus()
  const sheets = ['.conversation', '.thread'].map(where => page.querySelector(where)!.appendChild(Object.assign(document.createElement('dialog'), {open: true})))
  const to = arrivedHref('!r', '$e', '$t')
  goExactly(to)
  await show({}, readRoute(to))
  await vi.waitFor(() => expect(location.hash).toBe(at))
  expect(document.activeElement?.closest('.thread, .conversation')?.className.split(' ').at(-1) ?? null).toBe(cursor)
  expect(sheets.map(({open}) => open), 'the room’s would give the cursor back to its text box').toEqual([false, true])
  sheets.forEach(sheet => sheet.remove())
})

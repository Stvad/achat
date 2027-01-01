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
import {arrivedHref, panelHref, readRoute, roomHref, threadHref, writeHref} from './route'
import {takeFocus} from './shortcuts/focus'

vi.mock('./Conversation', () => ({Conversation: ({covered}: {covered: boolean}) => <i data-covered={covered} />}))
let isBeside: boolean
vi.mock('./beside', () => ({useRoomBeside: () => isBeside}))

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
/** One under another, and two under each other, which could never be closed. */
const PAGES = [['photo', 'list'], ['list'], ['one', 'other'], ['other', 'one']].map(([id, under]) => panelsFacet.of({id, title: `The ${id}`, under, Component: () => null}))
const extensions = {subscribe: nothing, version: () => 0, follow: nothing} as unknown as Extensions
const show = async (of: Partial<RoomSummary>, {threadId = null, panel = null, argument = null, of: isIn = async () => null, identities = {}}: {threadId?: string | null; panel?: string | null; argument?: string | null; of?: ChatApi['threads']['of']; identities?: Partial<ChatApi['identities']>} = {}) => {
  const room = {id: '!r', name: 'Garden', topic: '', picture: null, personId: null, invited: false, notify: 'all', ...of} as RoomSummary
  const chat = standIn({
    subscribe: nothing, room: () => room, rooms: () => [room], roomExtensions: {open: nothing, list: () => []}, identities: {watch: nothing, isAloneWith: () => false, of: () => null, ...identities},
    threads: {here: null, of: isIn, in: () => ({...chat})}, people: {watch: nothing, inRoom: async () => [], banned: async () => []},
    roomSettings: {allowed: async () => ({change: false, invite: false, unban: () => false})},
    replaced: {by: () => null, before: () => null},
    joining: {invitation: async () => ({from: null, known: false})},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...peopleFeature, roomLinesFacet.of({id: 'line', Component: () => <p>a line</p>}), ...PAGES])} extensions={extensions}><RoomView around={null} roomId="!r" threadId={threadId} panel={panel} argument={argument} /></AppProvider>))
}
const headers = () => [...page.querySelectorAll('header')].map(header => header.textContent)
const linkWith = (words: string, within: Element) => [...within.querySelectorAll('header a')].find(({textContent}) => textContent?.includes(words))?.getAttribute('href')
const about = () => [...page.querySelectorAll('.room-details .about p')].map(({textContent}) => textContent)

it('warns in the header of a chat that isn’t encrypted, and leads to what that means', async () => {
  await show({encrypted: false})
  expect(linkWith('Not encrypted', page)).toBe(panelHref('!r', 'about'))
})

it('says nothing there when the chat is encrypted', async () => {
  await show({encrypted: true})
  expect(headers()[0]).toContain('Garden')
  expect(headers()[0]).not.toContain('ncrypted')
})

it('says only that it isn’t sure while it isn’t known', async () => {
  await show({encrypted: null})
  expect(headers()[0]).toContain('May not be encrypted')
})

it('warns on an invitation, too, but only when it’s known', async () => {
  await show({encrypted: false, invited: true})
  expect(headers()[0]).toContain('Not encrypted')
  await show({encrypted: null, invited: true})
  expect(headers()[0]).not.toContain('ncrypted')
})

it('keeps signs that look like those for trust out of the name beside it', async () => {
  await show({encrypted: false, name: 'Garden 🔒'})
  expect(headers()[0]).not.toContain('🔒')
})

it('says “Verified” over a chat only if nobody else is in it', async () => {
  const sign = async (isAlone: boolean) => {
    await show({encrypted: true, personId: '@bea:x'}, {identities: {isAloneWith: () => isAlone, of: () => ({trust: 'verified', unconfirmed: []})}})
    return page.querySelector('header .verified-sign')?.getAttribute('aria-label') ?? null
  }
  expect(await sign(true)).toBe('Verified')
  expect(await sign(false)).toBeNull()
})

it('looks who is there and whether they’re still the same for as long as a chat is open, but not at an invitation', async () => {
  const stop = vi.fn()
  const watch = vi.fn(() => stop)
  await show({invited: true}, {identities: {watch}})
  expect(watch).not.toHaveBeenCalled()
  await show({invited: false}, {identities: {watch}})
  expect(watch.mock.calls).toEqual([['!r']])
  expect(stop).not.toHaveBeenCalled()
  await act(async () => root.render(null))
  expect(stop).toHaveBeenCalledOnce()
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
it('puts a page about the room beside the conversation where there’s space, in the place of a thread', async () => {
  await show({}, {panel: 'about'})
  expect(layout()).toEqual({covered: [true], isBeside: false, isThreadInert: null})
  isBeside = true
  await show({}, {panel: 'about'})
  expect(layout()).toEqual({covered: [false], isBeside: true, isThreadInert: null})
  await show({}, {panel: 'about', threadId: '$t'})
  expect(layout()).toEqual({covered: [false, true], isBeside: true, isThreadInert: true})
  await show({}, {panel: 'photo', threadId: '$t'})
  expect(layout(), 'what doesn’t ask for it covers both').toEqual({covered: [true, true], isBeside: false, isThreadInert: false})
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
  expect(takeFocus()).toBe(hasCursor)
})

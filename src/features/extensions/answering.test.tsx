import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, newMessagesFacet, panelsFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {Message, RoomPerson} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {extensionsFeature} from './index'

const ROOM = '!a:x'
const CODE = '/** @name Away */'
const AWAY = {id: 'b', eventId: '$1', addedBy: '@ann:x'}
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Panel}] = runtime.read(panelsFacet)
const SentBy = runtime.read(messageExtrasFacet).find(({id}) => id === 'sent-by-extension')!.Component
const hear = vi.fn()

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let isOpen: boolean
let people: number
let sentBy: () => Promise<string | null>
const LUNCH = {id: ROOM, name: 'Lunch', encrypted: true}
const chat = standIn({
  room: () => LUNCH, rooms: () => [LUNCH], drafts: createDevice().reopen(), identities: {of: () => null, look: async () => ({trust: 'none', unconfirmed: []})},
  ownExtensions: {list: () => undefined}, roomSettings: {isOpenToAll: () => isOpen}, people: {inRoom: async () => Array.from({length: people}, () => ({}) as RoomPerson)}, answers: {sentBy: () => sentBy()},
  roomExtensions: {
    list: () => [AWAY], mayChange: async () => false, whoMayChange: async () => [], forEveryone: async () => ({isOn: false, mayDecide: false}),
    load: async () => ({source: CODE, writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, version: '1', isAsWritten: true, after: null, afterId: null}),
  },
})
const until = (isSo: () => void) => vi.waitFor(async () => {
  await act(async () => {})
  isSo()
}, {timeout: 5000})
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = async (name: string) => {
  await until(() => expect(button(name)?.disabled).toBe(false))
  passTime(SECOND_TAP_MS)
  await act(async () => button(name)!.click())
}
const isAllowed = () => extensions.own.answers.rooms(extensions.own.ofRooms.idOf(ROOM, AWAY))
let disconnect = () => {}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  localStorage.clear()
  stopClock()
  ;[isOpen, people, sentBy] = [false, 2, async () => null]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => newMessagesFacet.of({id: 'away', hear})})})
  disconnect = extensions.connect(chat)
  extensions.follow(ROOM, [AWAY])
  await extensions.turnOn(ROOM, AWAY, CODE, {version: '1'})
  page = document.createElement('main')
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  disconnect()
  extensions.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('lets one answer by itself only once the person said yes to that conversation, and ends it with one press', async () => {
  await press('Let it reply by itself…')
  await until(() => expect(page.querySelector('[role=group]')?.getAttribute('aria-label')).toBe('May it reply by itself?'))
  expect(page.querySelector('[role=group] h3')!.textContent).toBe('Let “Away” reply by itself in “Lunch”?')
  expect(page.textContent).toContain('you won’t see a reply before it’s sent')
  await press('Not now')
  expect([isAllowed(), page.querySelector('[role=group]')]).toEqual([[], null])
  await press('Let it reply by itself…')
  await press('Allow')
  expect(isAllowed()).toEqual([ROOM])
  expect(page.textContent).toContain('Replies by itself in Lunch, on this device')
  expect(button('Let it reply by itself…')).toBeUndefined()
  await press('Stop')
  expect(isAllowed()).toEqual([])
})

it('says before that who can make it answer: many people, or anyone', async () => {
  people = 7
  await press('Let it reply by itself…')
  await until(() => expect(page.querySelector('[role=group] b')?.textContent).toBe(', and that’s 7 people'))
  expect(page.textContent).toContain('This ends when you turn the extension off, when it gets a new version, or when people can join without an invitation.')
  await press('Not now')
  isOpen = true
  await press('Let it reply by itself…')
  await until(() => expect(page.querySelector('[role=group] b')?.textContent).toBe(', and people may be able to join without an invitation'))
  expect(page.textContent).toContain('This ends when you turn the extension off or when it gets a new version.')
})

it('says on an answer that an extension sent it, whose, and by which name', async () => {
  const show = async (message: Partial<Message>, by: () => Promise<string | null>) => {
    sentBy = by
    await act(async () => root.render(null))
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><SentBy message={{kind: 'm.notice', roomId: ROOM, eventId: '$2', mine: true, ...message} as Message} /></AppProvider>))
    return page.textContent
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await show({}, async () => 'Away')).toBe('Sent by your extension “Away”')
  expect(await show({mine: false}, async () => 'Away')).toBe('Sent by an extension “Away”')
  expect(await show({}, async () => null), 'a person did').toBe('')
  expect(await show({}, async () => { throw new Error('offline') })).toBe('Sent by a program')
})

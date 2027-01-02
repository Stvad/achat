import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {formatDate, formatTime} from '@/app/dates'
import {panelsFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionCode, RoomExtension, RoomPerson} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'
import * as texts from './texts'

const GARDEN = '!garden:x'
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Panel}] = runtime.read(panelsFacet)
const one = (eventId: string): RoomExtension => ({id: 'seeds', eventId, addedBy: '@june:x'})
const code = (n: number) => `/** @name Seeds */\ncount(${n})`
const sentAt = (n: number) => Number(new Date(2026, 10, n, 14, 5))
const momentOf = (n: number) => `${formatDate(sentAt(n), Date.now())}, ${formatTime(sentAt(n))}`
const person = (name: string, over: Partial<RoomPerson> = {}): RoomPerson => ({id: `@${name.toLowerCase()}:x`, name, me: false, picture: null, role: null, level: 0, invited: false, banned: false, ...over})
const ME = person('Me', {me: true})

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let list: RoomExtension[]
let people: RoomPerson[]
/** What each person's achat says, by their id: the message with their version, or null if they have others on. Null while it isn't known. */
let said: Record<string, string | null> | null
let whoHas: ReadonlyMap<string, ReadonlyMap<string, string>> | null
let version: number
let moved: () => void
const listeners = new Set<() => void>()
const look = async (_: string, {eventId}: {eventId: string}) => {
  const n = Number(eventId.slice(1))
  if (!(n > 0)) throw new Error('achat can’t read its code.')
  const source = code(n)
  return {
    source, name: readClaims(source).name, hash: await hashOf(source), size: source.length, writtenBy: 'June', writer: {id: '@june:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null,
    isAsWritten: true, version: `v${n}`, after: n > 1 ? `v${n - 1}` : null, afterId: n > 1 ? `$${n - 1}` : null, sentAt: sentAt(n), ...(n === 1 && {isFirst: true}),
  } as ExtensionCode
}
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, room: (id: string) => ({id, name: 'Garden club', encrypted: true}), rooms: () => [], drafts: createDevice().reopen(),
  identities: {of: () => null, look: async () => ({trust: 'none', unconfirmed: []})}, whoHas: {in: () => whoHas},
  people: {
    inRoom: async () => people, watch: (_: string, changed: () => void) => {
      moved = changed
      return () => { moved = () => {} }
    },
  },
  ownExtensions: {list: () => undefined},
  roomExtensions: {list: () => list, mayChange: async () => false, forEveryone: async () => ({isOn: false, mayDecide: false}), ask: async () => list, look, load: look},
})
const settle = () => act(async () => { for (let i = 0; i < 25; i++) await new Promise(resolve => setTimeout(resolve)) })
const hear = async () => {
  version++
  whoHas = said && new Map(Object.entries(said).map(([id, eventId]) => [id, new Map(eventId === null ? [['tea', '$9']] : [['seeds', eventId]])]))
  await act(async () => listeners.forEach(listener => listener()))
  await settle()
}
const press = async (name: string) => {
  passTime(SECOND_TAP_MS)
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  await settle()
}
const count = () => page.querySelector('.who-uses p')?.textContent ?? null
const names = () => [...page.querySelectorAll('.uses-which > li')].map(line => `${line.querySelector('b')!.textContent}: ${[...line.querySelectorAll('.names li')].map(({textContent}) => textContent).join(' | ')}`)
const show = async () => {
  await hear()
  extensions.follow(GARDEN, list)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={GARDEN} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  keepCodeHere()
  stopClock()
  localStorage.clear()
  ;[version, list, people, said] = [0, [one('$3')], [ME, ...['Mira', 'Tom', 'Ana', 'Claude'].map(name => person(name))], {}]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  vi.spyOn(extensions.own, 'isFollowing').mockReturnValue(true)
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('says how many have it on, and who in which version, with the chat’s first', async () => {
  said = {'@mira:x': '$3', '@tom:x': '$1', '@ana:x': null}
  await show()
  expect(count()).toBe(texts.onForAtLeast(2, 5))
  expect(names()).toEqual([])
  await act(async () => extensions.turnOn(GARDEN, one('$2'), code(2)))
  await settle()
  expect(count(), 'oneself, before the chat has heard of it').toBe(texts.onForAtLeast(3, 5))
  await press(texts.whoHasIt)
  expect(names()).toEqual([`${texts.chatsVersion}: Mira`, `${texts.theirVersionFrom(momentOf(2))}: ${texts.oneself}`, `${texts.theirVersionFrom(momentOf(1))}: Tom`, `${texts.notOn}: Ana`, `${texts.notKnown}: Claude`])
  await press(texts.hideWho)
  expect(names()).toEqual([])
})

it('goes along with what changes', async () => {
  people = [ME, person('Mira'), person('Tom')]
  said = {'@mira:x': '$3', '@tom:x': '$3', '@gone:x': '$3'}
  await show()
  await press(texts.whoHasIt)
  expect([count(), names()]).toEqual([texts.onForSome(2, 3), [`${texts.chatsVersion}: Mira | Tom`, `${texts.notOn}: ${texts.oneself}`]])
  said = {...said, '@tom:x': null}
  await hear()
  expect([count(), names()]).toEqual([texts.onForSome(1, 3), [`${texts.chatsVersion}: Mira`, `${texts.notOn}: ${texts.oneself} | Tom`]])
  people = [ME, person('Mira'), person('June', {invited: true})]
  await act(async () => moved())
  await settle()
  expect([count(), names()], 'who left, and who hasn’t come').toEqual([texts.onForSome(1, 2), [`${texts.chatsVersion}: Mira`, `${texts.notOn}: ${texts.oneself}`]])
  list = [one('$4')]
  await hear()
  expect(names()).toEqual([`${texts.theirVersionFrom(momentOf(3))}: Mira`, `${texts.notOn}: ${texts.oneself}`])
  const [early, late] = [Promise.withResolvers<RoomPerson[]>(), Promise.withResolvers<RoomPerson[]>()]
  vi.spyOn(chat.people, 'inRoom').mockReturnValueOnce(early.promise).mockReturnValueOnce(late.promise)
  moved()
  moved()
  late.resolve([ME, person('Mira'), person('Tom')])
  await settle()
  early.resolve([ME, person('Mira')])
  await settle()
  expect(count(), 'an older answer comes last').toBe(texts.onForSome(1, 3))
})

it('says so if it’s on for all or for nobody, and doesn’t take what’s unknown for an off', async () => {
  people = [ME, person('Mira')]
  await show()
  expect(count()).toBe(texts.onForNobodyKnown)
  said = {'@mira:x': null}
  await hear()
  expect(count()).toBe(texts.onForNobody)
  said = {'@mira:x': '$3'}
  await act(async () => extensions.turnOn(GARDEN, one('$3'), code(3)))
  await hear()
  expect(count()).toBe(texts.onForAll(2))
})

it('shows nothing while it isn’t known, and where nobody else is', async () => {
  said = null
  await show()
  expect(count()).toBeNull()
  said = {}
  people = [ME]
  await hear()
  expect(count()).toBeNull()
})

it('goes on where a version can’t be read, or a name tries to be more than one or another’s', async () => {
  people = [ME, person('Mira', {name: 'Ana, Tom\n\u202eNot on: Tom'}), person('Eve', {name: 'P1✅'}), ...Array.from({length: 30}, (_, i) => person(`P${i}`))]
  said = {'@mira:x': '$none'}
  await show()
  await press(texts.whoHasIt)
  expect(names()[0]).toMatch(/^[^:]+: Ana, Tom ?Not on: Tom \(@mira:x\)$/)
  expect(names().at(-1)).toMatch(/^[^:]+: P1 ?\(@eve:x\) \| P0 \| .* \| P18 \| [^|]*11[^|]*$/)
})

it('names only some versions of many that others claim to have', async () => {
  people = [ME, ...Array.from({length: 15}, (_, i) => person(`P${i}`))]
  said = Object.fromEntries(people.slice(1).map(({id}, i) => [id, `$${Math.min(i, 13) + 4}`]))
  await show()
  await press(texts.whoHasIt)
  expect(names()).toHaveLength(12)
  expect([names()[9], names()[10]]).toEqual([expect.stringMatching(/: P0$/), `${texts.otherVersions}: P9 | P10 | P11 | P12`])
})

it('goes by what the chat knows of oneself while this device waits for a word about it', async () => {
  people = [ME, person('Mira')]
  vi.spyOn(extensions.own.ofRooms, 'inUse').mockReturnValue(new Map([[GARDEN, null]]))
  await show()
  await press(texts.whoHasIt)
  expect(names()).toEqual([`${texts.notKnown}: ${texts.oneself} | Mira`])
  vi.mocked(extensions.own.ofRooms.inUse).mockReturnValue(new Map())
  vi.mocked(extensions.own.isFollowing).mockReturnValue(false)
  await hear()
  expect(names(), 'nor before it follows the account’s list').toEqual([`${texts.notKnown}: ${texts.oneself} | Mira`])
  said = {'@me:x': '$3'}
  await hear()
  expect([count(), names()]).toEqual([texts.onForAtLeast(1, 2), [`${texts.chatsVersion}: ${texts.oneself}`, `${texts.notKnown}: Mira`]])
})

it('tells in the list of versions how many have each, and which one the chat has', async () => {
  said = {'@mira:x': '$3', '@tom:x': '$1', '@ana:x': '$1'}
  await show()
  await act(async () => extensions.turnOn(GARDEN, one('$1'), code(1)))
  await settle()
  await press(texts.versions)
  const versions = () => [...page.querySelectorAll('.versions > li')].map(each => [each.querySelector('b')!.textContent, each.querySelector('.choices small')?.textContent, [1, 2, 3].find(n => each.textContent.includes(texts.onForOthers(n)))])
  expect(versions()).toEqual([[momentOf(3), texts.chatsVersion, 1], [momentOf(2), undefined, undefined], [momentOf(1), undefined, 2]])
  list = [one('$4')]
  await hear()
  expect(versions().map(([, is]) => is), 'another one came meanwhile').toEqual([undefined, undefined, undefined])
})

it('says before a yes that the chat will see it, and not to those who have it on', async () => {
  const says = () => page.textContent.includes(texts.everyoneSees)
  await show()
  expect(says()).toBe(true)
  await press(texts.turnOn)
  expect(says()).toBe(false)
  list = [one('$4')]
  await hear()
  await press(texts.showTheNewOne)
  expect([says(), page.textContent.includes(texts.onlyThisCode)], 'about an update').toEqual([false, true])
})

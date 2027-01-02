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
  expect(count()).toBe('On for at least 2 of 5 people here.')
  expect(names()).toEqual([])
  await act(async () => extensions.turnOn(GARDEN, one('$2'), code(2)))
  await settle()
  expect(count(), 'oneself, before the chat has heard of it').toBe('On for at least 3 of 5 people here.')
  await press('Who has it')
  expect(names()).toEqual(['This chat’s version: Mira', `Version from ${momentOf(2)}: You`, `Version from ${momentOf(1)}: Tom`, 'Not on: Ana', 'Not known: Claude'])
  await press('Hide')
  expect(names()).toEqual([])
})

it('goes along with what changes', async () => {
  people = [ME, person('Mira'), person('Tom')]
  said = {'@mira:x': '$3', '@tom:x': '$3', '@gone:x': '$3'}
  await show()
  await press('Who has it')
  expect([count(), names()]).toEqual(['On for 2 of 3 people here.', ['This chat’s version: Mira | Tom', 'Not on: You']])
  said = {...said, '@tom:x': null}
  await hear()
  expect([count(), names()]).toEqual(['On for 1 of 3 people here.', ['This chat’s version: Mira', 'Not on: You | Tom']])
  people = [ME, person('Mira'), person('June', {invited: true})]
  await act(async () => moved())
  await settle()
  expect([count(), names()], 'who left, and who hasn’t come').toEqual(['On for 1 of 2 people here.', ['This chat’s version: Mira', 'Not on: You']])
  list = [one('$4')]
  await hear()
  expect(names()).toEqual([`Version from ${momentOf(3)}: Mira`, 'Not on: You'])
  const [early, late] = [Promise.withResolvers<RoomPerson[]>(), Promise.withResolvers<RoomPerson[]>()]
  vi.spyOn(chat.people, 'inRoom').mockReturnValueOnce(early.promise).mockReturnValueOnce(late.promise)
  moved()
  moved()
  late.resolve([ME, person('Mira'), person('Tom')])
  await settle()
  early.resolve([ME, person('Mira')])
  await settle()
  expect(count(), 'an older answer comes last').toBe('On for 1 of 3 people here.')
})

it('says so if it’s on for all or for nobody, and doesn’t take what’s unknown for an off', async () => {
  people = [ME, person('Mira')]
  await show()
  expect(count()).toBe('Nobody here has it on, as far as achat knows.')
  said = {'@mira:x': null}
  await hear()
  expect(count()).toBe('Nobody here has it on.')
  said = {'@mira:x': '$3'}
  await act(async () => extensions.turnOn(GARDEN, one('$3'), code(3)))
  await hear()
  expect(count()).toBe('On for all 2 people here.')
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
  await press('Who has it')
  expect(names()[0]).toMatch(/^Another version: Ana, Tom ?Not on: Tom \(@mira:x\)$/)
  expect(names().at(-1)).toMatch(/^Not known: P1 ?\(@eve:x\) \| P0 \| .* \| P18 \| and 11 others$/)
})

it('names only some versions of many that others claim to have', async () => {
  people = [ME, ...Array.from({length: 15}, (_, i) => person(`P${i}`))]
  said = Object.fromEntries(people.slice(1).map(({id}, i) => [id, `$${Math.min(i, 13) + 4}`]))
  await show()
  await press('Who has it')
  expect(names()).toHaveLength(12)
  expect([names()[9], names()[10]]).toEqual([expect.stringMatching(/^Version from .*: P0$/), 'Other versions: P9 | P10 | P11 | P12'])
})

it('goes by what the chat knows of oneself while this device waits for a word about it', async () => {
  people = [ME, person('Mira')]
  vi.spyOn(extensions.own.ofRooms, 'inUse').mockReturnValue(new Map([[GARDEN, null]]))
  await show()
  await press('Who has it')
  expect(names()).toEqual(['Not known: You | Mira'])
  vi.mocked(extensions.own.ofRooms.inUse).mockReturnValue(new Map())
  vi.mocked(extensions.own.isFollowing).mockReturnValue(false)
  await hear()
  expect(names(), 'nor before it follows the account’s list').toEqual(['Not known: You | Mira'])
  said = {'@me:x': '$3'}
  await hear()
  expect([count(), names()]).toEqual(['On for at least 1 of 2 people here.', ['This chat’s version: You', 'Not known: Mira']])
})

it('tells in the list of versions how many have each, and which one the chat has', async () => {
  said = {'@mira:x': '$3', '@tom:x': '$1', '@ana:x': '$1'}
  await show()
  await act(async () => extensions.turnOn(GARDEN, one('$1'), code(1)))
  await settle()
  await press('Versions')
  const versions = () => [...page.querySelectorAll('.versions > li')].map(each => [each.querySelector('b')!.textContent, each.querySelector('.choices small')?.textContent, / On for (.*?) here, as their achat says\./.exec(each.textContent)?.[1]])
  expect(versions()).toEqual([[momentOf(3), 'This chat’s version', 'one other person'], [momentOf(2), undefined, undefined], [momentOf(1), undefined, '2 others']])
  list = [one('$4')]
  await hear()
  expect(versions().map(([, is]) => is), 'another one came meanwhile').toEqual([undefined, undefined, undefined])
})

it('says before a yes that the chat will see it, and not to those who have it on', async () => {
  const says = () => page.textContent.includes('Everyone in this chat can see that you have it on, and which version.')
  await show()
  expect(says()).toBe(true)
  await press('Turn on')
  expect(says()).toBe(false)
  list = [one('$4')]
  await hear()
  await press('Show the new one')
  expect([says(), page.textContent.includes('Only this exact code will run.')], 'about an update').toEqual([false, true])
})

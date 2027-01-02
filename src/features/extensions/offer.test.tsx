import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider, type Extensions} from '@/app/context'
import {formatDate, formatTime} from '@/app/dates'
import {createLayers} from '@/app/extensions/layers'
import type {Place} from '@/app/extensions/own'
import {startTapping} from '@/app/settled.testing'
import type {RoomExtension, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Offer} from './Offer'

const CODE = '/** @name Quiet */\nexport default () => []'
let page: HTMLElement
let root: Root
let clock: ReturnType<typeof startTapping>
/** What the server says the conversation has, once it answers. */
let answer: (all: readonly RoomExtension[]) => void
const put = vi.fn(async (roomId: string) => ({id: 'q', eventId: `$new in ${roomId}`, addedBy: '@me:x'}))
const turnOn = vi.fn(async () => {})
/** What it has once something changed there. */
let current: readonly RoomExtension[] | null
/** Where they have it. */
let mine: readonly Partial<Place>[]
/** Who shared which one there, and when, if that's not just Bob. */
let about: Record<string, {writtenBy?: string; sentAt?: number}>
const runtime = resolveFacetRuntimeSync([])
const closed = vi.fn()
const rooms = [{id: '!a:x', name: 'Lunch', encrypted: true, lastActivity: 1, unread: 0, preview: '', picture: null}] as unknown as RoomSummary[]
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent?.includes(name))!
const press = async (name: string) => {
  await clock.pass(1000)
  await clock.tap(button(name))
}
/** What the conversation has. Code is hashed on another thread, which takes as long as the computer lets it. */
const there = async (all: readonly RoomExtension[]) => {
  await act(async () => answer(all))
  await vi.waitFor(async () => {
    await clock.pass(0)
    expect(page.textContent).not.toContain('Checking what this chat has')
  }, {interval: 0, timeout: 2000})
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  clock = startTapping()
  current = null
  about = {}
  mine = [{id: 'mine', carried: null, hash: 'hash', isOn: true}]
  let known: Promise<readonly RoomExtension[]> | undefined
  const inMessage = async (_: string, {id}: RoomExtension) => {
    if (id === 'lost') throw new Error('achat can’t read its code.')
    return {source: `${CODE}\n// older`, name: 'Quiet', writtenBy: 'Bob', writer: {id: '@bob:x', mine: false}, ...about[id]}
  }
  const chat = standIn({
    rooms: () => rooms, room: () => rooms[0], 
    roomExtensions: {
      mayChange: async () => true, current: async () => current ?? (known ??= new Promise(resolve => { answer = resolve })), put,
      load: inMessage, look: inMessage,
    },
  })
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
  const own = {ofRooms: {turnOn, idOf: (roomId: string, {id}: RoomExtension) => `${roomId} ${id}`}, placesOf: () => mine, hasCode: () => true, code: async () => CODE}
  const extensions = {own, subscribe: () => () => {}, version: () => 0, usesOwnOnly: () => false, layers: createLayers(runtime)} as unknown as Extensions
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Offer name="Quiet" writer="Ann" load={async () => CODE} onClose={closed} /></AppProvider>))
  await press('Lunch')
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  location.hash = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('says whose one it takes the place of before anything is sent, and leads there afterwards', async () => {
  expect(page.textContent).toContain('Checking what this chat has…')
  expect(button('Share').disabled).toBe(true)
  const all = [{id: 'q', eventId: '$1', addedBy: '@bob:x'}, {id: 'lost', eventId: '$2', addedBy: '@bob:x'}]
  await there(all)
  expect(page.textContent).toContain('This replaces the version that’s there, shared by Bob.')
  expect(page.textContent).toContain('Everyone in this chat can see that you have it on, and which version.')
  expect(page.textContent).toContain('All of this code is sent to “Lunch”, and nothing else. Everyone there can read it.')
  expect(page.textContent).toContain('They’ll see that you shared it, but not that it came from Ann.')
  expect(page.textContent).toContain('achat can’t read one of this chat’s extensions. If it’s “Quiet” too, the chat will have it twice.')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  expect(put).not.toHaveBeenCalled()
  await press('Share')
  expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: CODE}, 'q', all, expect.objectContaining({signal: expect.any(AbortSignal)}) as object]])
  expect(turnOn).toHaveBeenCalledExactlyOnceWith('!a:x', {id: 'q', eventId: '$new in !a:x', addedBy: '@me:x'}, CODE, {from: undefined, version: undefined, isNext: true})
  expect(closed).toHaveBeenCalledOnce()
  expect(decodeURIComponent(location.hash)).toContain('!a:x')
})

it('asks which one it replaces if the chat has several with its name', async () => {
  await there([{id: 'q', eventId: '$1', addedBy: '@bob:x'}, {id: 'r', eventId: '$2', addedBy: '@bob:x'}])
  expect(page.textContent).toContain('This chat has “Quiet” twice. Which one should this replace?')
  expect([page.textContent!.includes('This replaces'), button('Share').disabled]).toEqual([false, true])
  await clock.pass(1000)
  await act(async () => page.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click())
  expect(page.textContent).toContain('This replaces the version that’s there, shared by Bob.')
  await press('Share')
  expect(put.mock.calls[0][2 as never]).toBe('r')
})

it('says when each was sent where the same person shared two, unless that’s no day', async () => {
  const [first, second] = [3, 4].map(day => Number(new Date(2026, 10, day, 14, 5)))
  about = {q: {sentAt: first}, r: {sentAt: second}, s: {sentAt: 1e20}, t: {writtenBy: 'Ann', sentAt: first}}
  await there(Object.keys(about).map(id => ({id, eventId: `$${id}`, addedBy: '@bob:x'})))
  const on = (at: number) => ` on ${formatDate(at, Date.now())}, ${formatTime(at)}`
  expect([...page.querySelectorAll('label')].map(({textContent}) => textContent)).toEqual([`The one shared by Bob${on(first)}`, `The one shared by Bob${on(second)}`, 'The one shared by Bob', 'The one shared by Ann'])
})

it('tells anew what happens if the chat has other ones by the time they press', async () => {
  await there([])
  current = [{id: 'q', eventId: '$1', addedBy: '@bob:x'}]
  await press('Share')
  await vi.waitFor(() => expect(page.textContent).toContain('This replaces the version that’s there, shared by Bob.'))
  expect(page.textContent).toContain('just changed, so nothing was sent. Look at what happens now, and try again.')
  expect(put).not.toHaveBeenCalled()
  await press('Share')
  expect(put).toHaveBeenCalledOnce()
})

it('says that theirs stays as it is', async () => {
  await there([])
  await vi.waitFor(() => expect(page.textContent).toContain('For you it’s on there right away. Yours stays as it is.'))
})

it('sends nothing once it’s closed, whatever comes then', async () => {
  await act(async () => root.render(null))
  await there([])
  expect(put).not.toHaveBeenCalled()
  expect(location.hash).toBe('')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Replacement, RoomPreview} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, composersOf} from './context'
import {Conversation} from './Conversation'
import {carriersFacet} from './extensionPoints'
import {Replaced} from './Replaced'
import {roomHref} from './route'
import {startTapping} from './settled.testing'

vi.mock('./Timeline', () => ({Timeline: () => null}))
vi.mock('./Composer', () => ({Composer: () => <textarea />}))
let page: HTMLElement
let root: Root
let clock: ReturnType<typeof startTapping>
beforeEach(() => {
  clock = startTapping()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  location.hash = roomHref('!old')
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const IS_UNKNOWN_THERE = 'doesn’t say that it belongs to this one'
const BEA = {id: '@bea:x.org', name: 'Bea', me: false, picture: null}
const NEXT = {address: '!new', via: ['x.org']}
const CLOSED: Replacement = {next: NEXT, by: BEA, joined: false, confirmed: false}
const FOUND: RoomPreview = {id: '!new', name: 'Garden 2', topic: '', picture: null, people: 3, encrypted: true, space: false, access: 'open'}
const NEW = {id: '!new', name: 'Garden 2', picture: null, encrypted: true, invited: false}
/** `arrives` is whether the new room is in the list once it was joined. */
const show = async (closed: Replacement | null, {look = async () => FOUND, join = async () => '!new', arrives = true, room = NEW, isLive = {now: true}, confirmed = true}: {look?: () => Promise<RoomPreview>; join?: () => Promise<string>; arrives?: boolean; room?: typeof NEW; isLive?: {now: boolean}; confirmed?: boolean | null} = {}) => {
  let [version, now] = [0, closed]
  const listeners = new Set<() => void>()
  const come = (isConfirmed: boolean | null = confirmed) => act(async () => {
    now = {...closed!, joined: true, confirmed: isConfirmed}
    version++
    listeners.forEach(listener => listener())
  })
  const say = () => act(async () => {
    version++
    listeners.forEach(listener => listener())
  })
  const joining = {look: vi.fn(look), join: vi.fn(join)}
  const chat = standIn({
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) }, version: () => version,
    room: (id: string) => (id === '!old' ? {id, replaced: closed !== null} : id === '!new' && now?.joined ? room : null),
    rooms: () => [], live: () => isLive.now, identities: {mayWrite: () => true, doubts: () => []}, replaced: {by: () => now, before: () => null}, joining,
  })
  const carry = vi.fn(async () => {})
  const composers = composersOf(chat)
  composers.setText('!old', 'half a thought')
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(carriersFacet.of({id: 'x', carry}))}><Conversation roomId="!old" covered={false} /></AppProvider>))
  const press = async (name: string) => {
    await clock.pass(1000)
    await clock.tap(button(name))
    if (name === 'Join' && arrives) await come()
  }
  return {joining, carry, composers, press, come, say}
}
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const isLeft = () => location.hash !== roomHref('!old')

it('leaves the text box where it is while a room is open', async () => {
  await show(null)
  expect([!!page.querySelector('textarea'), !!page.querySelector('.replaced')]).toEqual([true, false])
})

it('says who closed the room and where it leads before anyone joins, then takes the draft along', async () => {
  const {joining, carry, composers, press} = await show(CLOSED)
  expect(page.querySelector('textarea')).toBeNull()
  for (const words of ['Bea', '@bea:x.org', 'Garden 2', '!new', '3 people', 'half a thought']) expect(page.textContent).toContain(words)
  expect(page.querySelector('.new-room p')!.textContent, 'and nothing of its encryption').toBe('Garden 2!new3 people')
  expect(joining.join).not.toHaveBeenCalled()
  await press('Join')
  expect(joining.join).toHaveBeenCalledWith(NEXT)
  expect(location.hash).toBe(roomHref('!new'))
  expect([composers.read('!old').text, composers.read('!new').text]).toEqual(['', 'half a thought'])
  expect(carry).toHaveBeenCalledWith(expect.objectContaining({roomId: '!old'}), expect.objectContaining({roomId: '!new'}))
})

it('keeps the draft where it was when joining doesn’t work, and says why', async () => {
  const {carry, composers, press} = await show(CLOSED, {look: () => Promise.reject(new Error('no')), join: () => Promise.reject(new Error('You are not invited.')), arrives: false})
  expect(page.textContent).toContain('The server says nothing about this room.')
  expect(page.textContent).toContain('You may need an invitation.')
  await press('Join')
  expect(page.querySelector('[role=alert]')?.textContent).toBe('You are not invited.')
  expect([isLeft(), composers.read('!old').text, carry.mock.calls.length, button('Join')?.disabled]).toEqual([false, 'half a thought', 0, false])
})

it('takes the draft along only once the new room is there, and leaves someone alone who has gone elsewhere by then', async () => {
  const {composers, press, come} = await show(CLOSED, {arrives: false})
  await press('Join')
  expect([isLeft(), composers.read('!old').text]).toEqual([false, 'half a thought'])
  await act(async () => root.render(null))
  await come()
  expect([isLeft(), composers.read('!old').text]).toEqual([false, 'half a thought'])
})

it('keeps the draft when the new room turns out to be a space, which only somebody in it is told', async () => {
  let isIn = false
  const {composers, press} = await show(CLOSED, {arrives: false, look: async () => { if (!isIn) throw new Error('no'); return {...FOUND, space: true} }, join: async () => { isIn = true; return '!new' }})
  await press('Join')
  expect(page.textContent).toContain('That’s a space')
  expect([isLeft(), composers.read('!old').text, button('Join')]).toEqual([false, 'half a thought', undefined])
})

it('offers to join also when the server takes long to say anything', async () => {
  await show(CLOSED, {look: () => new Promise(() => {})})
  expect([page.textContent.includes('Looking'), button('Join')]).toEqual([true, undefined])
  await clock.pass(8000)
  expect([page.textContent.includes('says nothing about this room'), !!button('Join')]).toEqual([true, true])
})

it('warns when the new room isn’t encrypted, and doesn’t offer to join a space', async () => {
  await show(CLOSED, {look: async () => ({...FOUND, encrypted: false})})
  expect(page.querySelector('.trust.warning')?.textContent).toBe('Not encrypted')
  await act(async () => root.render(null))
  await show(CLOSED, {look: async () => ({...FOUND, space: true})})
  expect(button('Join')).toBeUndefined()
})

it('says which room it opens when you’re in it already, and if that one doesn’t know of this', async () => {
  const {joining, composers, press} = await show({...CLOSED, joined: true}, {room: {...NEW, name: 'Work', encrypted: false}})
  for (const words of [IS_UNKNOWN_THERE, 'Work', '!new', 'Not encrypted']) expect(page.textContent).toContain(words)
  await press('Open')
  expect([location.hash, composers.read('!new').text]).toEqual([roomHref('!new'), 'half a thought'])
  expect([joining.look.mock.calls.length, joining.join.mock.calls.length]).toEqual([0, 0])
  await act(async () => root.render(null))
  await show({...CLOSED, joined: true, confirmed: true})
  expect(page.textContent).not.toContain(IS_UNKNOWN_THERE)
})

it('leads nowhere when the one who closed it named no room, and still shows the draft', async () => {
  const {joining} = await show({...CLOSED, next: null})
  expect(page.textContent).toContain('didn’t say where it goes on')
  expect(page.textContent).toContain('half a thought')
  expect([page.querySelectorAll('button').length, joining.look.mock.calls.length]).toEqual([0, 0])
})

it('looks again where it leads once there’s a connection', async () => {
  const isLive = {now: false}
  const {say} = await show(CLOSED, {isLive, look: async () => { if (!isLive.now) throw new Error('offline'); return FOUND }})
  expect(page.textContent).toContain('Without a connection')
  isLive.now = true
  await say()
  expect(page.textContent).toContain('Garden 2')
})

it('warns that the new room doesn’t belong to this one only once that’s known', async () => {
  await show({...CLOSED, joined: true, confirmed: null})
  expect(page.textContent).not.toContain(IS_UNKNOWN_THERE)
})

it('doesn’t go by itself to a room that doesn’t say it belongs to this one, but warns first', async () => {
  const {press, come, composers, carry} = await show(CLOSED, {confirmed: null})
  await press('Join')
  expect([isLeft(), button('Open')], 'not known yet').toEqual([false, undefined])
  await come(false)
  expect(isLeft()).toBe(false)
  expect(page.textContent).toContain(IS_UNKNOWN_THERE)
  expect([composers.read('!old').text, composers.read('!new').text, carry.mock.calls.length]).toEqual(['half a thought', '', 0])
  await press('Open')
  expect([isLeft(), composers.read('!new').text]).toEqual([true, 'half a thought'])
})

it('goes there once it says so, also if that takes a moment', async () => {
  const {press, come, composers} = await show(CLOSED, {confirmed: null})
  await press('Join')
  await come(true)
  expect([isLeft(), composers.read('!new').text]).toEqual([true, 'half a thought'])
})

it('says in a thread only that the room is closed, and leads to where the rest is said', async () => {
  const look = vi.fn(async () => FOUND)
  const thread = {id: '!old', replaced: true}
  const chat = standIn({room: () => thread, rooms: () => [], live: () => true, identities: {mayWrite: () => true, doubts: () => []}, replaced: {by: () => CLOSED, before: () => null}, joining: {look}, threads: {here: '$t'}})
  composersOf(chat).setText('!old', 'mine leaks')
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Replaced roomId="!old" /></AppProvider>))
  expect(page.textContent).toContain('This chat goes on in a new room.')
  expect(page.querySelector('blockquote')?.textContent).toBe('mine leaks')
  expect([page.querySelector('a')?.textContent, page.querySelector('a')?.getAttribute('href'), button('Join'), look.mock.calls.length]).toEqual(['See where', roomHref('!old'), undefined, 0])
})

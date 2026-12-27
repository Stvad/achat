import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Replacement, RoomPreview} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, composersOf} from './context'
import {Conversation} from './Conversation'
import {carriersFacet} from './extensionPoints'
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

const BEA = {id: '@bea:x.org', name: 'Bea', me: false, picture: null}
const NEXT = {address: '!new', via: ['x.org']}
const CLOSED: Replacement = {next: NEXT, by: BEA, joined: false, confirmed: false}
const FOUND: RoomPreview = {id: '!new', name: 'Garden 2', topic: '', picture: null, people: 3, encrypted: true, space: false, access: 'open'}
const show = async (closed: Replacement | null, {look = async () => FOUND, join = async () => '!new'}: {look?: () => Promise<RoomPreview>; join?: () => Promise<string>} = {}) => {
  const joining = {look: vi.fn(look), join: vi.fn(join)}
  const chat = {
    subscribe: () => () => {}, version: () => 0, room: (id: string) => (id === '!old' ? {id, replaced: closed !== null} : null), rooms: () => [], drafts: createDevice().reopen(), threads: {here: null},
    identities: {mayWrite: () => true, doubts: () => []}, replaced: {by: () => closed, before: () => null}, joining,
  } as unknown as ChatApi
  const carry = vi.fn(async () => {})
  const composers = composersOf(chat)
  composers.setText('!old', 'half a thought')
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(carriersFacet.of({id: 'x', carry}))}><Conversation roomId="!old" covered={false} /></AppProvider>))
  return {joining, carry, composers}
}
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = async (name: string) => {
  await clock.pass(1000)
  await clock.tap(button(name))
}
const isLeft = () => location.hash !== roomHref('!old')

it('leaves the text box where it is while a room is open', async () => {
  await show(null)
  expect([!!page.querySelector('textarea'), !!page.querySelector('.replaced')]).toEqual([true, false])
})

it('says who closed the room and where it leads before anyone joins, then takes the draft along', async () => {
  const {joining, carry, composers} = await show(CLOSED)
  expect(page.querySelector('textarea')).toBeNull()
  for (const words of ['Bea', '@bea:x.org', 'Garden 2', '!new', '3 people', 'half a thought']) expect(page.textContent).toContain(words)
  expect(page.textContent).not.toContain('ncrypted')
  expect(joining.join).not.toHaveBeenCalled()
  await press('Join')
  expect(joining.join).toHaveBeenCalledWith(NEXT)
  expect(location.hash).toBe(roomHref('!new'))
  expect([composers.read('!old').text, composers.read('!new').text]).toEqual(['', 'half a thought'])
  expect(carry).toHaveBeenCalledWith(expect.objectContaining({roomId: '!old'}), expect.objectContaining({roomId: '!new'}))
})

it('keeps the draft where it was when joining doesn’t work, and says why', async () => {
  const {carry, composers} = await show(CLOSED, {look: () => Promise.reject(new Error('no')), join: () => Promise.reject(new Error('You are not invited.'))})
  expect(page.textContent).toContain('The server says nothing about this room.')
  expect(page.textContent).toContain('You may need an invitation.')
  await press('Join')
  expect(page.querySelector('[role=alert]')?.textContent).toBe('You are not invited.')
  expect([isLeft(), composers.read('!old').text, carry.mock.calls.length, button('Join')?.disabled]).toEqual([false, 'half a thought', 0, false])
})

it('leaves someone alone who has gone elsewhere while it joined', async () => {
  let joined: (id: string) => void = () => {}
  const {composers} = await show(CLOSED, {join: () => new Promise(resolve => { joined = resolve })})
  await press('Join')
  location.hash = '#/'
  await act(async () => joined('!new'))
  expect([location.hash, composers.read('!old').text]).toEqual(['#/', 'half a thought'])
})

it('warns when the new room isn’t encrypted, and doesn’t offer to join a space', async () => {
  await show(CLOSED, {look: async () => ({...FOUND, encrypted: false})})
  expect(page.querySelector('.trust.warning')?.textContent).toBe('Not encrypted')
  await act(async () => root.render(null))
  await show(CLOSED, {look: async () => ({...FOUND, space: true})})
  expect(button('Join')).toBeUndefined()
})

it('opens the new room when you’re in it, and says so if that one doesn’t know of this', async () => {
  const {joining, composers} = await show({...CLOSED, joined: true})
  expect(page.textContent).toContain('doesn’t say that it belongs to this one')
  await press('Open')
  expect([location.hash, composers.read('!new').text]).toEqual([roomHref('!new'), 'half a thought'])
  expect([joining.look.mock.calls.length, joining.join.mock.calls.length]).toEqual([0, 0])
  await act(async () => root.render(null))
  await show({...CLOSED, joined: true, confirmed: true})
  expect(page.textContent).not.toContain('doesn’t say')
})

it('leads nowhere when the one who closed it named no room, and still shows the draft', async () => {
  const {joining} = await show({...CLOSED, next: null})
  expect(page.textContent).toContain('didn’t say where it goes on')
  expect(page.textContent).toContain('half a thought')
  expect([page.querySelectorAll('button').length, joining.look.mock.calls.length]).toEqual([0, 0])
})

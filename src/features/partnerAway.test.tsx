import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {roomStatusFacet} from '@/app/extensionPoints'
import type {Person, RoomPerson, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {partnerAwayFeature} from './partnerAway'

const [KIM, LEE] = ['@kim:example.org', '@lee:example.org']
const somebody = (id: string, over: Partial<RoomPerson> = {}): RoomPerson => ({id, name: 'Kim', me: false, picture: null, role: null, level: 0, invited: false, banned: false, ...over})
const NOT_YET = '@kim:example.org hasn’t accepted the invitation yet. Until they do, they can’t read what you write here.'
const GONE = '@kim:example.org isn’t in this chat, so they don’t get what you write here.'

let root: Root
let page: HTMLElement
let there: () => Promise<RoomPerson[]>
let left: Person | null
let banned: RoomPerson[]
let isLive: boolean
let room: Partial<RoomSummary>
let changed: () => void
const [stop, listeners] = [vi.fn(), new Set<() => void>()]
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.createElement('div')
  root = createRoot(page);
  [left, banned, isLive, room] = [null, [], true, {personId: KIM}]
  stop.mockClear()
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})
const open = () => {
  let version = 0
  const chat = standIn({
    live: () => isLive, version: () => version, room: () => ({id: '!r', replaced: false, ...room}) as RoomSummary,
    subscribe: listener => {
      const hear = () => { version++; listener() }
      listeners.add(hear)
      return () => void listeners.delete(hear)
    },
    people: {inRoom: () => there(), former: async () => left, banned: async () => banned, watch: (_, hear) => { changed = hear; return stop }},
  })
  const runtime = resolveFacetRuntimeSync([partnerAwayFeature])
  const [{Component}] = runtime.read(roomStatusFacet)
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" /></AppProvider>))
}
const said = () => page.textContent
const change = () => act(async () => changed())
const tell = () => act(async () => listeners.forEach(hear => hear()))

it('says while the other one hasn’t accepted yet, until they’re there, and when they’ve gone', async () => {
  there = async () => [somebody(KIM, {invited: true})]
  await open()
  expect(said()).toBe(NOT_YET)
  there = async () => [somebody(KIM)]
  await change()
  expect(said()).toBe('')
  there = async () => []
  left = somebody(KIM)
  await change()
  expect(said()).toBe(GONE);
  [left, banned] = [null, [somebody(KIM, {banned: true})]]
  await change()
  expect(said()).toBe(GONE)
})

it('says nothing as long as nothing is known of them, and keeps what was known when it can’t be found out', async () => {
  there = async () => []
  await open()
  expect(said()).toBe('')
  there = async () => [somebody(KIM, {invited: true})]
  await change()
  there = async () => { throw new Error('offline') }
  await change()
  expect(said()).toBe(NOT_YET)
})

it('looks again once there’s a connection', async () => {
  isLive = false
  there = async () => { throw new Error('offline') }
  await open()
  there = async () => [somebody(KIM, {invited: true})]
  isLive = true
  await tell()
  expect(said()).toBe(NOT_YET)
})

it('forgets what it asked before there was a connection', async () => {
  const before = Promise.withResolvers<RoomPerson[]>()
  isLive = false
  there = () => before.promise
  await open()
  there = async () => [somebody(KIM)]
  isLive = true
  await tell()
  await act(async () => before.resolve([somebody(KIM, {invited: true})]))
  expect(said()).toBe('')
})

it('goes by the last answer, whichever comes back last', async () => {
  const [slow, fast] = [Promise.withResolvers<RoomPerson[]>(), Promise.withResolvers<RoomPerson[]>()]
  there = () => slow.promise
  await open()
  there = () => fast.promise
  await change()
  await act(async () => fast.resolve([somebody(KIM)]))
  await act(async () => slow.resolve([somebody(KIM, {invited: true})]))
  expect(said()).toBe('')
})

it('says nothing of one person in the chat with another, and listens no longer than it’s there', async () => {
  there = async () => [somebody(KIM, {invited: true})]
  await open()
  there = () => new Promise(() => {})
  room = {personId: LEE}
  await tell()
  expect(said()).toBe('')
  expect(stop).toHaveBeenCalledOnce()
})

it('doesn’t move the text box away during a tap', async () => {
  there = async () => []
  await open()
  there = async () => [somebody(KIM, {invited: true})]
  await act(async () => void dispatchEvent(new Event('pointerdown')))
  await change()
  expect(said()).toBe('')
  await act(async () => void dispatchEvent(new Event('pointercancel')))
  expect(said()).toBe(NOT_YET)
})

it.each([['a group', {personId: null}], ['one that was closed', {personId: KIM, replaced: true}]])('says nothing in %s', async (_, which) => {
  there = async () => [somebody(KIM, {invited: true})]
  room = which
  await open()
  expect(said()).toBe('')
})

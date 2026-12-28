import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {roomStatusFacet} from '@/app/extensionPoints'
import type {Person, RoomPerson, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {partnerAwayFeature} from './partnerAway'

const KIM = '@kim:example.org'
const kim = (invited = false) => ({id: KIM, name: 'Kim', me: false, picture: null, role: null, level: 0, invited, banned: false}) satisfies RoomPerson
const NOT_YET = '@kim:example.org hasn’t accepted the invitation yet. Until they do, they can’t read what you write here.'
const GONE = '@kim:example.org isn’t in this chat. They declined the invitation or left, so they don’t get what you write here.'

let root: Root
let page: HTMLElement
let there: () => Promise<RoomPerson[]>
let left: Person | null
let changed: () => void
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.createElement('div')
  root = createRoot(page)
  left = null
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})
const open = (room: Partial<RoomSummary> = {}, threadId: string | null = null) => {
  const chat = standIn({
    room: () => ({id: '!r', personId: KIM, replaced: false, ...room}) as RoomSummary, threads: {here: threadId},
    people: {inRoom: () => there(), former: async () => left, watch: (_, hear) => { changed = hear; return () => {} }},
  })
  const runtime = resolveFacetRuntimeSync([partnerAwayFeature])
  const [{Component}] = runtime.read(roomStatusFacet)
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" /></AppProvider>))
}
const said = () => page.textContent

it('says while the other one hasn’t accepted yet, until they’re there, and when they’ve gone', async () => {
  there = async () => [kim(true)]
  await open()
  expect(said()).toBe(NOT_YET)
  there = async () => [kim()]
  await act(async () => changed())
  expect(said()).toBe('')
  there = async () => []
  left = kim()
  await act(async () => changed())
  expect(said()).toBe(GONE)
})

it('says nothing as long as it isn’t known', async () => {
  there = async () => []
  await open()
  expect(said()).toBe('')
  there = async () => { throw new Error('offline') }
  await act(async () => changed())
  expect(said()).toBe('')
})

it('goes by the last answer, whichever comes back last', async () => {
  const [slow, fast] = [Promise.withResolvers<RoomPerson[]>(), Promise.withResolvers<RoomPerson[]>()]
  there = () => slow.promise
  await open()
  there = () => fast.promise
  await act(async () => changed())
  await act(async () => fast.resolve([kim()]))
  await act(async () => slow.resolve([kim(true)]))
  expect(said()).toBe('')
})

it.each([
  ['in a group', {personId: null}, null],
  ['in one that was closed', {replaced: true}, null],
  ['in a thread, beside the chat that says it', {}, '$root'],
])('says nothing %s', async (_, room, threadId) => {
  there = async () => [kim(true)]
  await open(room, threadId)
  expect(said()).toBe('')
})

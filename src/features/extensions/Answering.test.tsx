import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Extensions} from '@/app/extensions/running'
import {createLayers} from '@/app/extensions/layers'
import {startTapping} from '@/app/settled.testing'
import type {Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Answering, SentBy} from './Answering'

const runtime = resolveFacetRuntimeSync([])
const room = {id: '!a:x', name: 'Lunch'} as RoomSummary
let page: HTMLElement
let root: Root
let clock: ReturnType<typeof startTapping>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  clock = startTapping()
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const press = async (name: string) => {
  await clock.pass(1000)
  await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!)
  await clock.pass(0)
}

it.each([[false, 'if people can come in'], [true, 'and people may be able to come in without an invitation']])('asks before one may answer by itself, with its name and the conversation’s, and then says that it does (open to all: %s)', async (isOpen, words) => {
  let [allowed, version] = [[] as string[], 0]
  const listeners = new Set<() => void>()
  const allow = vi.fn((_: string, roomId: string) => {
    allowed = [roomId]
    version++
    listeners.forEach(listener => listener())
  })
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const extensions = {subscribe, version: () => version, layers: createLayers(runtime), own: {answers: {rooms: () => allowed, isPossible: () => true, allow}, whole: () => [{id: 'x', hash: 'its code'}]}} as unknown as Extensions
  const chat = standIn({subscribe, version: () => version, rooms: () => [room], room: () => room, people: {inRoom: async () => []}, roomSettings: {isOpenToAll: () => isOpen}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Answering id="x" name="Away" only={room.id} /></AppProvider>))
  expect(page.textContent).toBe('Let it answer by itself…')
  await press('Let it answer by itself…')
  const question = page.querySelector('[role=group][aria-label="May it answer by itself?"]')!
  expect(question.querySelector('h3')!.textContent).toBe('Let “Away” answer by itself in “Lunch”?')
  expect(question.textContent).toContain(words)
  expect(allow).not.toHaveBeenCalled()
  await press('Allow')
  expect(allow.mock.calls).toEqual([['x', room.id, {hash: 'its code', name: 'Away', isOpen}]])
  expect(page.textContent).toBe('Answers by itself in Lunch, on this deviceStop this')
})

it.each([
  ['Sent by your extension “Away”', {mine: true}, async () => 'Away'],
  ['Sent by an extension “Away”', {mine: false}, async () => 'Away'],
  ['', {mine: false}, async () => null],
  ['Sent by a program', {mine: false}, async () => { throw new Error('unreadable') }],
])('says of an answer: %s', async (words, whose, sentBy) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const message = {kind: 'm.notice', roomId: room.id, eventId: '$1', ...whose} as Message
  await act(async () => root.render(<AppProvider chat={standIn({answers: {sentBy}})} runtime={runtime}><SentBy message={message} /></AppProvider>))
  expect(page.textContent).toBe(words)
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message, Quote} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageLinksFeature} from './messageLinks'

const runtime = resolveFacetRuntimeSync(messageLinksFeature)
const [{Component: Linked}] = runtime.read(messageExtrasFacet)
const quote = (over: Partial<Quote> = {}): Quote => ({id: '$q', senderName: null, text: '', picture: null, state: 'unknown', trustIssue: null, ...over})

let page: HTMLElement
let root: Root
let live: boolean
let version: number
const listeners = new Set<() => void>()
const load = vi.fn(async () => {})
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, live: () => live, replies: {load},
})
const show = (...linked: Quote[]) =>
  act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Linked message={{roomId: '!r:x', linked} as unknown as Message} /></AppProvider>))
const connect = (is: boolean) => act(async () => {
  live = is
  version++
  listeners.forEach(listener => listener())
})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  ;[live, version] = [true, 0]
  load.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('shows only what’s known of a linked message', async () => {
  await show(quote(), quote({id: '$gone', state: 'gone'}), quote({id: '$known', state: 'known', senderName: 'Bea', text: 'coming?'}))
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Beacoming?'])
})

it('looks again once there’s a connection, but not for what it has', async () => {
  live = false
  await show(quote())
  expect(load).toHaveBeenCalledTimes(1)
  await connect(true)
  expect(load).toHaveBeenCalledTimes(2)
  await show(quote({state: 'known'}))
  await connect(false)
  await connect(true)
  expect(load).toHaveBeenCalledTimes(2)
})

it('has a link only to what the server has', () => {
  const {applies} = runtime.read(actionsFacet).find(({id}) => id === 'copy-link')!
  const isOffered = (over: Partial<Message>) => (applies as (at: object) => boolean)({chat, message: {eventId: '$q', kind: 'm.text', ...over}})
  expect([isOffered({}), isOffered({eventId: null}), isOffered({kind: 'deleted'})]).toEqual([true, false, false])
})

it('copies the link', async () => {
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const {run} = runtime.read(actionsFacet).find(({id}) => id === 'copy-link')!
  const message = {eventId: '$q'} as Message
  const linkTo = vi.fn(() => 'https://matrix.to/#/!r:x/$q')
  await (run as (at: object) => Promise<void>)({message, chat: standIn({joining: {linkTo}})})
  expect(linkTo).toHaveBeenCalledExactlyOnceWith(message)
  expect(writeText).toHaveBeenCalledExactlyOnceWith('https://matrix.to/#/!r:x/$q')
  writeText.mockRestore()
})

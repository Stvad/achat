import {readFileSync} from 'node:fs'
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {actionsAbout} from '@/app/actions'
import {Contributions} from '@/app/Boundary'
import {AppProvider, RoomProvider, useFacet} from '@/app/context'
import {actionsFacet, messageRenderersFacet, pickRenderer, roomBannersFacet, roomStatusFacet, type Place} from '@/app/extensionPoints'
import type {Extension} from '@/app/extensions/offer'
import {createExtensions} from '@/app/extensions/running'
import type {Message, PersonValue, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'

// Several extensions in one conversation, beside all that achat has itself.

const ROOM = '!a:x'
const EXAMPLE = readFileSync('extensions/example.js', 'utf8')
const CHEERS = readFileSync('extensions/cheers.js', 'utf8')
/** As they were before all actions were in one list. */
const FROM_BEFORE = `/** @name From before */
export default ({messageActionsFacet, roomStatusFacet, change, React: {createElement: h}}) => [
  roomStatusFacet.of({id: 'before/status', Component: () => h('p', null, 'Still here')}),
  change(messageActionsFacet, 'copy', () => null),
]`
const BREAKS = `/** @name Breaks */
export default ({messageRenderersFacet}) => messageRenderersFacet.of({id: 'breaks', matches: () => true, Component: () => { throw new Error('no') }})`

const runtime = resolveFacetRuntimeSync(features)
const say = (body: string) => ({id: body, eventId: `$${body}`, roomId: ROOM, senderId: '@bob:x', senderName: 'Bob', kind: 'm.text', body, mine: false, linked: [], content: {}}) as unknown as Message
let messages: Message[]
let values: PersonValue[] | null
const sendText = vi.fn(async () => {})
const put = vi.fn(async () => {})
const listeners = new Set<() => void>()
let version = 0
const chat = standIn({
  subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)), version: () => version,
  room: () => null, rooms: () => [], messages: () => messages, sendText, values: {of: () => values, put}, people: {me: '@me:x'},
})
const at: Place<'message'> = {message: say('here I am!'), chat, compose: () => {}, open: () => {}, show: () => {}, write: () => {}}

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let on: RoomExtension[]

/** The conversation, as far as these extensions change it. */
const Conversation = () => {
  const renderers = useFacet(messageRenderersFacet)
  return <>
    <header><Contributions items={useFacet(roomBannersFacet).filter(({id}) => id === 'cheers/button')} props={{roomId: ROOM}} /></header>
    {messages.map(message => {
      const {Component} = pickRenderer(renderers, message)!
      return <article key={message.id}><Component message={message} /></article>
    })}
    <footer><Contributions items={useFacet(roomStatusFacet).filter(({id}) => /^(example|before)\//.test(id))} props={{roomId: ROOM}} /></footer>
  </>
}
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const hear = async () => {
  version++
  await act(async () => listeners.forEach(listener => listener()))
}
const turnOn = async (id: string, source: string) => {
  const extension = {id, eventId: `$${id}`, addedBy: '@bob:x'}
  on = [...on, extension]
  extensions.follow(ROOM, on)
  await act(() => extensions.turnOn(ROOM, extension, source))
  await settle()
  return () => extensions.state(ROOM, extension)
}
const action = (id: string) => actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').find(each => each.id === id)
const has = (id: string) => action(id)?.applies?.(at) ?? false

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('event', {isTrusted: true, type: 'click'})
  const kept = new Map<string, string>()
  vi.stubGlobal('caches', {open: async () => ({put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)})})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {}) // React tells of what a boundary caught
  localStorage.clear()
  ;[messages, values, on] = [[say('shall we?'), say('here I am!')], null, []]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async address => ({default: new Function(kept.get(address)!.replace('export default', 'return'))() as Extension})})
  page = document.createElement('main')
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><RoomProvider value={ROOM}><Conversation /></RoomProvider></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
const footer = () => page.querySelector('footer')!.textContent
const strong = () => [...page.querySelectorAll('strong')].map(({textContent}) => textContent)

it('adds an action and a line, wraps messages and takes an action away, and goes on beside one that uses an old name and one that can’t draw', async () => {
  expect([has('copy'), has('example/thanks'), footer(), strong()]).toEqual([true, false, '', []])
  const example = await turnOn('example', EXAMPLE)
  expect([has('copy'), has('example/thanks'), footer(), strong()]).toEqual([false, true, 'Questions so far: 1', ['here I am!']])
  messages = [...messages, say('really?')]
  await hear()
  expect(footer()).toBe('Questions so far: 2')
  await action('example/thanks')!.run(at)
  expect(sendText).toHaveBeenCalledExactlyOnceWith(ROOM, {body: 'Thanks, Bob!'})

  const before = await turnOn('before', FROM_BEFORE)
  expect(before()).toEqual({kind: 'failed', why: expect.stringContaining('messageActionsFacet is now actionsFacet')})
  const breaks = await turnOn('breaks', BREAKS)
  await settle()
  expect(breaks()).toEqual({kind: 'broken', why: 'Error: no'})
  expect(example().kind).toBe('on')
  expect([has('copy'), footer(), strong()], 'and nothing of the others').toEqual([false, 'Questions so far: 2', ['here I am!']])
  expect(page.querySelectorAll('article')).toHaveLength(3)
})

it('counts what everybody pressed, and adds only to one’s own', async () => {
  await turnOn('cheers', CHEERS)
  const button = () => page.querySelector<HTMLButtonElement>('header button')!
  expect([button().textContent, button().disabled], 'while nobody knows').toEqual(['🎉 Cheers · …', true])
  values = [{personId: '@me:x', value: 2}, {personId: '@bob:x', value: 5}, {personId: '@eve:x', value: 'a lot'}]
  await hear()
  expect([button().textContent, button().disabled]).toEqual(['🎉 Cheers · 7', false])
  await act(async () => button().click())
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, 'cheers/count', 3)
  put.mockRejectedValueOnce(new Error('offline'))
  await act(async () => button().click())
  expect(button().textContent).toBe('Not sent. 🎉 Cheers · 7')
})

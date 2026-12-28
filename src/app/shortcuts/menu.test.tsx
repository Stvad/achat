import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, RoomProvider} from '../context'
import {actionsFacet, messageMenuTopFacet, type MessageAction} from '../extensionPoints'
import {MessageList} from '../MessageList'
import {roomHref} from '../route'
import {Sheet} from '../Sheet'
import {Shortcuts} from '.'
import {shellShortcuts} from './shell'

const all = ['one', 'two'].map(id => ({id, eventId: `$${id}`, roomId: '!r', senderId: '@b:x', senderName: 'B', sentAt: 1, body: id, status: 'sent', content: {}}) as Message)
const chat = standIn({messages: () => all, room: () => null, happenings: () => [], replaced: {before: () => null}, identities: {others: () => null}})
const run = vi.fn<(what: string) => void>()
const action = (id: string, more: Partial<MessageAction>) => actionsFacet.of({about: 'message', id, label: id, run: ({message}) => run(`${id} ${message.id}`), ...more})
let hasField = false
let isCovered = false
const runtime = resolveFacetRuntimeSync([
  shellShortcuts,
  action('reply', {keys: 'q'}), action('thread', {keys: ['t', 'ArrowRight']}), action('copy', {keys: 'Mod+c'}), action('hidden', {keys: 'h', notIn: ['menu']}),
  action('elsewhere', {keys: 'e', applies: ({message}) => message.id === 'one'}), action('entered', {keys: 'Enter'}),
  action('fails', {keys: 'f', run: async () => { throw new Error('No connection') }}),
  messageMenuTopFacet.of({id: 'field', applies: () => hasField, Component: () => <input type="search" />}),
  messageMenuTopFacet.of({id: 'cover', applies: () => isCovered, Component: () => <Sheet label="Over it" onClose={() => {}}>{() => <p>…</p>}</Sheet>}),
])

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  location.hash = roomHref('!r')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  hasField = false
  isCovered = false
  run.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const menu = () => document.querySelector('dialog[aria-label="Message options"]')
const openMenu = async () => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><RoomProvider value="!r"><section className="conversation"><div className="timeline"><ol><MessageList roomId="!r" messages={all} /></ol></div></section><Shortcuts /></RoomProvider></AppProvider>))
  await act(async () => document.querySelector<HTMLElement>('[data-id=two] .more')!.click())
  expect(menu()).not.toBeNull()
}
const press = async (key: string, {isReal = true, target = document.body, ...more}: KeyboardEventInit & {isReal?: boolean; target?: Element} = {}) => {
  const event = Object.defineProperty(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more}), 'isTrusted', {value: isReal})
  await act(async () => void target.dispatchEvent(event))
  return event.defaultPrevented
}

it.each([['q', {}, 'reply two'], ['c', {ctrlKey: true}, 'copy two']])('the keys beside an entry do it for that message, and close the menu: %s', async (key, more, what) => {
  await openMenu()
  expect(await press(key, more), 'or it would be written in the text box').toBe(true)
  expect(run.mock.calls).toEqual([[what]])
  expect(menu()).toBeNull()
})

it('says why one didn’t work', async () => {
  await openMenu()
  await press('f')
  expect(document.querySelector('[role=alert]')!.textContent).toBe('No connection')
})

it.each<[string, string, KeyboardEventInit & {isReal?: boolean}]>([
  ['isn’t in the menu', 'h', {}], ['doesn’t apply to the message', 'e', {}], ['isn’t shown', 'ArrowRight', {}], ['presses the button that has the focus', 'Enter', {}],
  ['is still held', 'q', {repeat: true}], ['code presses', 'q', {isReal: false}],
])('leaves alone what %s', async (_, key, more) => {
  await openMenu()
  await press(key, more)
  expect(run).not.toHaveBeenCalled()
  expect(menu()).not.toBeNull()
})

it('leaves letters to a field in the menu, also before it has the focus', async () => {
  hasField = true
  await openMenu()
  expect(await press('q')).toBe(false)
  expect(run).not.toHaveBeenCalled()
})

it('does nothing while something lies over the menu', async () => {
  isCovered = true
  await openMenu()
  await press('q')
  await press('q', {target: menu()!})
  expect(run).not.toHaveBeenCalled()
})

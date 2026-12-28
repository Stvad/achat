import {act, type ReactNode} from 'react'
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
import type {Bound} from './bind'
import {parseKeys} from './keys'
import {entryOf} from './menu'
import {shellShortcuts} from './shell'

const all = ['one', 'two'].map(id => ({id, eventId: `$${id}`, roomId: '!r', senderId: '@b:x', senderName: 'B', sentAt: 1, body: id, status: 'sent', content: {}}) as Message)
const chat = standIn({messages: () => all, room: () => null, happenings: () => [], replaced: {before: () => null}, identities: {others: () => null}})
const run = vi.fn<(what: string) => void>()
const action = (id: string, more: Partial<MessageAction>) => actionsFacet.of({about: 'message', id, label: id, run: ({message}) => run(`${id} ${message.id}`), ...more})
let field: ReactNode = null
let isCovered = false
const runtime = resolveFacetRuntimeSync([
  shellShortcuts,
  action('reply', {keys: 'q'}), action('thread', {keys: ['t', 'ArrowRight']}), action('copy', {keys: 'Mod+c'}), action('hidden', {keys: 'h', notIn: ['menu']}),
  action('elsewhere', {keys: 'e', applies: ({message}) => message.id === 'one'}), action('entered', {keys: 'Enter'}), action('escaped', {keys: 'Escape'}),
  actionsFacet.of({about: 'openRoom', id: 'copy', label: 'Of the same name', keys: 'Mod+c', run: () => run('something else')}),
  action('fails', {keys: 'f', run: async () => { throw new Error('No connection') }}),
  messageMenuTopFacet.of({id: 'field', applies: () => field !== null, Component: () => field}),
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
  field = null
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
  ['isn’t in the menu', 'h', {}], ['doesn’t apply to the message', 'e', {}], ['isn’t shown', 'ArrowRight', {}], ['presses the button that has the focus', 'Enter', {}], ['closes the menu by itself', 'Escape', {}],
  ['is still held', 'q', {repeat: true}], ['code presses', 'q', {isReal: false}],
])('leaves alone what %s', async (_, key, more) => {
  await openMenu()
  await press(key, more)
  expect(run).not.toHaveBeenCalled()
  expect(menu()).not.toBeNull()
})

it('copies what’s selected in the menu, if something is', async () => {
  await openMenu()
  getSelection()!.selectAllChildren(menu()!.querySelector('.menu-about')!)
  expect(await press('c', {ctrlKey: true}), 'the browser does it').toBe(false)
  expect(run).not.toHaveBeenCalled()
  await press('q')
  expect(run.mock.calls).toEqual([['reply two']])
})

it.each([
  ['a search', <input type="search" />], ['a choice', <select />], ['a text', <div contentEditable suppressContentEditableWarning />], ['one that’s still loading', <p aria-busy>…</p>],
])('leaves letters to a field in the menu, also before it has the focus: %s', async (_, element) => {
  field = element
  await openMenu()
  expect(await press('q')).toBe(false)
  expect(run).not.toHaveBeenCalled()
})

it('takes nothing for an entry that a room’s extension brought, because no keys are shown there', async () => {
  await openMenu()
  const press = new KeyboardEvent('keydown', {key: 'q'})
  const entry = (ofRoom: boolean) => entryOf(menu() as HTMLDialogElement, [{action: {about: 'message', id: 'reply', label: 'reply', run: () => {}}, combinations: [parseKeys('q')!], ofRoom, hasRoomsKeys: ofRoom, nth: 0} satisfies Bound], press)
  expect(entry(false)?.row.dataset.id).toBe('two')
  expect(entry(true)).toBeNull()
})

it('does nothing while something lies over the menu', async () => {
  isCovered = true
  await openMenu()
  await press('q')
  await press('q', {target: menu()!})
  expect(run).not.toHaveBeenCalled()
})

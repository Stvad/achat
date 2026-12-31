import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider, RoomProvider} from './context'
import {actionsFacet, messageBarFacet, messageExtrasFacet, type MessageAction} from './extensionPoints'
import {MessageList} from './MessageList'
import {roomHref, threadHref} from './route'
import {SECOND_TAP_MS} from './settled'
import {HALF_TO_HALF_MS, passTime, stopClock} from './settled.testing'
import {Shortcuts} from './shortcuts'
import {expectFocus, focusRow, takeFocus} from './shortcuts/focus'
import {shellShortcuts} from './shortcuts/shell'

const message = (id: string) => ({id, eventId: `$${id}`, roomId: '!r', senderId: '@b:x', senderName: 'B', sentAt: 1, body: id, status: 'sent', content: {}}) as Message
const all = ['one', 'two'].map(message)
const chat = standIn({messages: () => all, room: () => null, happenings: () => [], replaced: {before: () => null}, identities: {others: () => null}})
const run = vi.fn()
let isLate = false
let fail: (error: Error) => void
const action = (id: string, more: Partial<MessageAction> = {}) => actionsFacet.of({about: 'message', id, label: id, inBar: id[0], run: () => run(id), ...more})
const runtime = resolveFacetRuntimeSync([
  shellShortcuts, action('reply', {applies: () => !isLate}), action('forward', {inBar: undefined}), action('never', {applies: () => false}),
  action('fails', {run: () => new Promise((_, reject) => { fail = reject })}), action('emoji', {before: 'reply', notIn: ['menu']}),
  action('leads', {inBar: {path: 'M1 2z'}, notIn: ['menu'], after: 'fails', run: () => { location.hash = threadHref('!r', '$one') }}),
  messageBarFacet.of({id: 'start', Component: ({message: {id}}) => <button>{id}</button>}),
  messageExtrasFacet.of({id: 'below', place: 'below', Component: () => <i className="reaction" />}),
])

let page: HTMLElement
let root: Root
beforeEach(async () => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = roomHref('!r')
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><RoomProvider value="!r"><section className="conversation"><div className="timeline"><ol><MessageList roomId="!r" messages={all} /></ol></div></section><Shortcuts /></RoomProvider></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  run.mockClear()
  vi.unstubAllGlobals()
})
let at = 0
/** `still`: what's under the mouse has moved, and not the mouse. */
const point = (what: string, {still = false, ...more}: PointerEventInit & {still?: boolean} = {}) =>
  act(async () => void page.querySelector(what)!.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, pointerType: 'mouse', clientX: still ? at : ++at, ...more})))
const leave = (id = 'one') => act(async () => void page.querySelector(`[data-id=${id}]`)!.dispatchEvent(new PointerEvent('pointerout', {bubbles: true, relatedTarget: page})))
const inBar = () => [...page.querySelectorAll('.message-bar button')].map(({textContent}) => textContent)

it('has the buttons that depend on the message, then the actions that asked for it, in the order of the menu, and the menu', async () => {
  expect(inBar()).toEqual([])
  await point('[data-id=two] .bubble')
  expect(inBar()).toEqual(['two', 'e', 'r', 'f', '', '⋯'])
  expect(page.querySelector('[aria-label=leads] path')!.getAttribute('d')).toBe('M1 2z')
  await act(async () => page.querySelector<HTMLElement>('[aria-label=reply]')!.click())
  expect(run).toHaveBeenCalledWith('reply')
})

it('says why something didn’t work, also once the mouse has gone', async () => {
  await point('[data-id=one] .bubble')
  await act(async () => page.querySelector<HTMLElement>('[aria-label=fails]')!.click())
  await leave()
  expect(page.querySelector('[role=alert]'), 'not yet').toBeNull()
  await act(async () => fail(new Error('Not now.')))
  expect(page.querySelector('[role=alert]')!.textContent).toBe('Not now.')
})

it('comes only when a hand moves the mouse there, or a double click could be for two messages', async () => {
  await point('[data-id=one] .bubble')
  await point('[data-id=one] .message-bar button')
  expect(inBar()[0], 'it stays while the mouse is on it').toBe('one')
  await leave()
  expect(inBar()).toEqual([])
  await point('[data-id=two] .bubble', {still: true})
  expect(inBar()).toEqual([])
  await point('.timeline')
  await point('[data-id=two] .bubble', {still: true})
  expect(inBar(), 'it came to rest somewhere else').toEqual([])
  await point('[data-id=two] .bubble')
  expect(inBar()[0]).toBe('two')
})

it('goes when the mouse is elsewhere, also if nothing said that it left', async () => {
  await point('[data-id=one] .bubble')
  await point('[data-id=one] .bubble', {still: true})
  expect(inBar()[0], 'the message moved under it').toBe('one')
  await point('.timeline')
  expect(inBar()).toEqual([])
})

it('doesn’t come up while a hand trembles between two clicks', async () => {
  const click = () => act(async () => void page.querySelector('.timeline')!.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'mouse', clientX: at})))
  await point('.timeline')
  await click()
  passTime(HALF_TO_HALF_MS)
  await point('[data-id=two] .bubble')
  expect(inBar()).toEqual([])
  await point('[data-id=two] .bubble', {clientX: at += 20})
  expect(inBar()[0], 'on its way elsewhere').toBe('two')
  await leave('two')
  await click()
  passTime(SECOND_TAP_MS)
  await point('[data-id=two] .bubble')
  expect(inBar()[0], 'later').toBe('two')
})

it('isn’t for a finger, nor while text is being selected, nor over the name and what else is around the message', async () => {
  await point('[data-id=one] .bubble', {pointerType: 'touch'})
  expect(inBar()).toEqual([])
  await point('[data-id=one] .bubble', {buttons: 1})
  expect(inBar()).toEqual([])
  await point('[data-id=one] .reaction')
  expect(inBar()).toEqual([])
  await point('[data-id=one] .sender')
  expect(inBar()).toEqual([])
  await point('[data-id=one]')
  expect(inBar()[0], 'beside it is fine').toBe('one')
  await point('[data-id=one] .reaction')
  expect(inBar()).toEqual([])
})

it.each([['with', true], ['without', false]])('leaves Enter for the menu of a message, %s the bar', async (_, isPointedAt) => {
  if (isPointedAt) await point('[data-id=one] .bubble')
  focusRow(page.querySelector<HTMLElement>('[data-id=one]')!)
  const enter = Object.defineProperty(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true, cancelable: true}), 'isTrusted', {value: true})
  await act(async () => void document.activeElement!.dispatchEvent(enter))
  expect(page.querySelector('dialog')?.getAttribute('aria-label')).toBe('Message options')
})

it('leaves the focus where someone was typing', async () => {
  await point('[data-id=one] .bubble')
  const press = new MouseEvent('mousedown', {bubbles: true, cancelable: true})
  page.querySelector('[aria-label=reply]')!.dispatchEvent(press)
  expect(press.defaultPrevented).toBe(true)
})

it('still gives the cursor to a thread that isn’t drawn yet at the second half of a double click', async () => {
  await point('[data-id=one] .bubble')
  const press = (type: string, timeStamp: number, clientX = 50) => Object.defineProperty(new PointerEvent(type, {bubbles: true, clientX, clientY: 50}), 'timeStamp', {value: timeStamp})
  await act(async () => void page.querySelector('[aria-label=leads]')!.dispatchEvent(press('click', 20_000)))
  expectFocus()
  page.dispatchEvent(press('pointerdown', 20_100))
  expect(takeFocus()).toBe(true)
  expectFocus()
  page.dispatchEvent(press('pointerdown', 20_200, 500))
  expect(takeFocus(), 'somebody went on elsewhere').toBe(false)
})

it.each([['leads', true, 1000], ['reply', false, 9000]])('takes the second half of a double click on “%s” from what’s there then: %s', async (id, isDropped, clickedAt) => {
  await point('[data-id=one] .bubble')
  const press = (type: string, timeStamp: number) => Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, clientX: 50, clientY: 50}), 'timeStamp', {value: timeStamp})
  await act(async () => void page.querySelector(`[aria-label=${id}]`)!.dispatchEvent(press('click', clickedAt)))
  const second = press('mousedown', clickedAt + 100)
  page.dispatchEvent(second)
  expect(second.defaultPrevented).toBe(isDropped)
})

it('does nothing that isn’t possible any more', async () => {
  await point('[data-id=one] .bubble')
  isLate = true
  await act(async () => page.querySelector<HTMLElement>('[aria-label=reply]')!.click())
  isLate = false
  expect(run).not.toHaveBeenCalled()
  expect(page.querySelector('[role=alert]')!.textContent).toBe('That isn’t possible any more.')
})

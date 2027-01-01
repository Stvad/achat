import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {AppProvider} from '../context'
import {actionsFacet} from '../extensionPoints'
import {panelHref, roomHref, threadHref} from '../route'
import {goTo, leaveRoomBox, wakeTextBox} from './focus'
import {Shortcuts} from '.'

const chat = standIn({
  subscribe: () => () => {}, version: () => 0, drafts: createDevice().reopen(), rooms: () => [], room: () => ({invited: false}),
  threads: {here: null, in: () => chat}, around: {here: null, in: () => chat}, messages: () => [{id: 'one', roomId: '!a:x', body: 'one'}],
})
const done = vi.fn()
const runtime = resolveFacetRuntimeSync([
  actionsFacet.of({about: 'message', id: 'edit', label: 'Edit', keys: 'e', run: () => { done('edit') }}),
  actionsFacet.of({about: 'openRoom', id: 'mine', label: 'Mine', keys: 'Mod+b', run: () => { done('mine') }}),
])

const Page = ({thread, over}: {thread: boolean; over: 'page' | 'dialog' | 'whole page' | null}) => (
  <>
    <nav><input aria-label="Search" /><ul className="rooms"><li><a href={roomHref('!a:x')}>A</a></li></ul></nav>
    <div className="room" data-room="!a:x" data-thread={thread ? '$t' : undefined}>
      <section className="conversation">
        <div className="timeline"><ol><li className="message" data-id="one"><div className="bubble">one</div><button>👏 1</button></li></ol></div>
        <footer className="composer"><textarea aria-label="room" /></footer>
      </section>
      {thread && <section className="panel thread"><p>in the thread</p><footer className="composer"><textarea aria-label="thread" /></footer></section>}
      {over === 'whole page' && <section className="panel"><h2>About</h2></section>}
      {over === 'page' && <section className="panel beside"><h2>About</h2><button>Mute</button></section>}
    </div>
    {over === 'dialog' && <dialog open><button>Close</button></dialog>}
    <Shortcuts />
  </>
)

let root: Root
const show = ({thread = false, over = null}: Partial<Parameters<typeof Page>[0]> = {}) => act(async () => {
  if (thread) location.hash = threadHref('!a:x', '$t')
  root.render(<AppProvider chat={chat} runtime={runtime}><Page thread={thread} over={over} /></AppProvider>)
})
const find = (what: string) => document.querySelector<HTMLElement>(what)!
const real = <E extends Event>(event: E) => Object.defineProperty(event, 'isTrusted', {value: true})
/** As a mouse does: what can have the focus gets it, and with anything else it's gone. */
const click = (what: string) => act(async () => {
  find(what).dispatchEvent(real(new Event('pointerdown', {bubbles: true})))
  const taker = find(what).closest<HTMLElement>('a, button, input, textarea')
  if (taker) taker.focus()
  else (document.activeElement as HTMLElement).blur()
})
const press = async (key: string, more: KeyboardEventInit = {}, {altGr = false} = {}) => {
  const event = real(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more}))
  event.getModifierState = name => altGr && name === 'AltGraph' // jsdom takes any Alt for it
  await act(async () => { document.activeElement!.dispatchEvent(event) })
  return event.defaultPrevented
}
const at = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName

let hasFinger: boolean
const onA = (platform: string) => vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  hasFinger = false
  onA('Linux x86_64')
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)' && hasFinger, addEventListener: () => {}, removeEventListener: () => {}}))
  done.mockClear()
  location.hash = roomHref('!a:x')
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await show()
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['a chat was picked in the list', '.rooms a'],
  ['a message was clicked', '.bubble'],
  ['a button of a message was clicked', '.message button'],
])('what’s typed after %s goes to the text box, and the browser writes it', async (_, what) => {
  await click(what)
  expect(at()).not.toBe('room')
  expect(await press('h')).toBe(false)
  expect(at()).toBe('room')
})

it.each<[string, KeyboardEventInit, {altGr?: boolean}?]>([
  ['H', {shiftKey: true}], ['é', {}], ['7', {}], ['@', {ctrlKey: true, altKey: true}, {altGr: true}], ['v', {ctrlKey: true}], ['Dead', {}],
])('so does %s', async (key, more, how) => {
  await click('.bubble')
  await press(key, more, how)
  expect(at()).toBe('room')
})

it.each<[string, KeyboardEventInit]>([
  [' ', {}], ['Enter', {}], ['Tab', {}], ['ArrowUp', {}], ['Escape', {}], ['Shift', {shiftKey: true}], ['Backspace', {}],
  ['c', {ctrlKey: true}], ['f', {altKey: true}], ['a', {metaKey: true}], ['h', {repeat: true}],
])('but not %s with %o, which is for something else', async (key, more) => {
  await click('.rooms a')
  await press(key, more)
  expect(at()).toBe('A')
})

it.each<[string, KeyboardEventInit, string]>([
  ['å', {altKey: true}, 'room'], ['v', {metaKey: true}, 'room'], ['v', {ctrlKey: true}, 'A'], ['c', {metaKey: true}, 'A'],
])('on a Mac, %s with %o leaves the focus at %s', async (key, more, where) => {
  onA('MacIntel')
  await click('.rooms a')
  await press(key, more)
  expect(at()).toBe(where)
})

it('pastes also with a keyboard for another alphabet', async () => {
  await click('.bubble')
  await press('м', {code: 'KeyV', ctrlKey: true})
  expect(at()).toBe('room')
})

it.each<[string, () => Promise<unknown>]>([
  ['went to another window and back', async () => {
    await press('c', {ctrlKey: true})
    await press('Meta')
    find('.rooms a').dispatchEvent(new Event('focusin', {bubbles: true}))
  }],
  ['closed with Escape what they had opened', async () => {
    find('nav input').focus()
    await press('Escape')
    find('.rooms a').focus()
  }],
])('also for somebody who %s', async (_, meanwhile) => {
  await click('.rooms a')
  await meanwhile()
  await press('h')
  expect(at()).toBe('room')
})

it.each<[string, () => Promise<unknown>]>([['Enter', () => press('Enter')], ['a click', () => click('.rooms a')]])('once somebody who got to a chat with keys opens it with %s', async (_, open) => {
  await press('Tab')
  find('.rooms a').focus()
  await open()
  await press('h')
  expect(at()).toBe('room')
})

it('leaves alone where somebody writes already', async () => {
  await click('nav input')
  await press('h')
  expect(at()).toBe('Search')
})

it('leaves somebody alone who got to something with keys', async () => {
  await click('.bubble')
  await press('Tab')
  await act(async () => find('.rooms a').focus())
  await press('h')
  expect(at()).toBe('A')
})

it('also if that’s the chat they had clicked before', async () => {
  await click('.rooms a')
  await click('.bubble')
  await press('Tab')
  await act(async () => find('.rooms a').focus())
  await press('h')
  expect(at()).toBe('A')
})

it('a shortcut stays one, and a letter that would act on a message is only a letter without one', async () => {
  await click('.bubble')
  await press('b', {ctrlKey: true})
  expect([done.mock.calls, at()]).toEqual([[['mine']], 'BODY'])
  await press('e')
  expect([done.mock.calls.length, at()]).toEqual([1, 'room'])
})

it('writes in the thread, unless the room beside it was used last', async () => {
  await show({thread: true})
  await click('.rooms a')
  await press('h')
  expect(at()).toBe('thread')
  await click('.bubble')
  await press('h')
  expect(at()).toBe('room')
})

it('not while something is open over the page', async () => {
  await click('.bubble')
  await show({over: 'dialog'})
  await press('h')
  expect(at()).toBe('BODY')
})

it('not into a chat that’s behind a page, also when that was opened from there', async () => {
  await click('.bubble')
  location.hash = panelHref('!a:x', 'about')
  await show({over: 'whole page'})
  await press('h')
  expect(at()).toBe('BODY')
})

it('not into the chat from before, when the next one isn’t there yet', async () => {
  await click('.rooms a')
  location.hash = roomHref('!b:x')
  await press('h')
  expect(at()).toBe('A')
})

it('nor into the room or a thread from before while the next thread opens', async () => {
  await click('.bubble')
  location.hash = threadHref('!a:x', '$t')
  await press('h')
  expect(at()).toBe('BODY')
  await show({thread: true})
  await press('h')
  expect(at()).toBe('room')
})

it('nor once the dialog closes that led to the next one', async () => {
  goTo(roomHref('!b:x'))
  wakeTextBox()
  expect(at()).toBe('BODY')
  location.hash = roomHref('!a:x')
  wakeTextBox()
  expect(at()).toBe('room')
})

it('not from a page that another page beside the chat led to', async () => {
  await show({over: 'page'})
  await click('.beside button')
  await show()
  await show({over: 'page'})
  await press('h')
  expect(at()).toBe('BODY')
})

it('nor when keys lead to the next one', async () => {
  find('textarea').focus()
  goTo(roomHref('!a:x'))
  expect(at()).toBe('room')
  goTo(roomHref('!b:x'))
  expect(at()).toBe('BODY')
})

it('not from a page beside the chat that’s in use, but again once the chat is', async () => {
  await show({over: 'page'})
  for (const what of ['.beside button', '.beside h2']) {
    await click(what)
    await press('h')
    expect(at(), what).not.toBe('room')
  }
  await click('.bubble')
  await press('h')
  expect(at()).toBe('room')
})

it('not behind a page that covers the chat, but with a keyboard at a tablet as at a computer', async () => {
  await click('.bubble')
  find('.conversation').inert = true
  await press('h')
  expect(at()).toBe('BODY')
  find('.conversation').inert = false
  hasFinger = true
  await press('h')
  expect(at()).toBe('room')
})

it.each([['a message', '.conversation .bubble'], ['a button', '.conversation .message button'], ['the text box', '.conversation textarea']])('types where a notification led, not in the room beside it, where %s was clicked before', async (_, what) => {
  await show({thread: true})
  await click(what)
  hasFinger = true // or the thread has the cursor
  leaveRoomBox()
  expect(at()).toBe('BODY')
  await press('x')
  expect(at()).toBe('thread')
})

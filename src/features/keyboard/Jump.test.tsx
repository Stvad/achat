import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, searchSectionsFacet, type Action} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring} from '@/app/extensions/offer'
import type {Extensions} from '@/app/extensions/running'
import {roomHref} from '@/app/route'
import {HALF_TO_HALF_MS, passTime, stopClock} from '@/app/settled.testing'
import {Shortcuts} from '@/app/shortcuts'
import {focusRow} from '@/app/shortcuts/focus'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {keyboardFeature} from '.'
import {spacesFeature} from '../spaces'
import {startChatFeature} from '../startChat'
import {Jump} from './Jump'

const chat = {
  subscribe: () => () => {}, version: () => 0, rooms: () => [], people: {find: async () => []}, joining: {addressIn: () => null},
} as unknown as ChatApi
/** As the search for messages: until it knows more, it shows what it found for the words before. */
const section = (busy: boolean) => searchSectionsFacet.of({id: 'found', Component: () => <section aria-busy={busy}><ul><li><a href="#/room/found">Found</a></li></ul></section>})

let root: Root
const close = vi.fn()
const open = async (busy: boolean) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([section(busy)])}><Jump close={close} /></AppProvider>))
  const box = document.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'words')
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
  expect(document.querySelector('a')).not.toBeNull()
  await act(async () => box.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})))
}

beforeEach(() => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  close.mockClear()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('Enter goes to the first result', async () => {
  await open(false)
  expect(close).toHaveBeenCalled()
})

it('Enter doesn’t go to a result for the words before', async () => {
  await open(true)
  expect(close).not.toHaveBeenCalled()
})

// Doing something from there. The sheet is opened by keys, as it always is.

const ROOM = '!a:x'
const done = vi.fn<(what: string) => void>()
let messages = [{id: 'one', roomId: ROOM, body: 'hello'}]
let notify = 'all'
const room = {id: ROOM, name: 'Lake', invited: false, unread: 0, notify: 'all', lastActivity: 1}
const wholeChat = {
  ...chat, rooms: () => [room], room: () => ({...room, notify}), messages: () => messages, people: {find: async () => []}, drafts: createDevice().reopen(),
} as unknown as ChatApi
const asked = vi.fn(() => true)
const onMessage = (id: string, more: object = {}) => actionsFacet.of({about: 'message', id, label: id, applies: asked, run: ({message}: {message: {id: string}}) => done(`${id} ${message.id}`), ...more} as Action)
const base = resolveFacetRuntimeSync([
  searchSectionsFacet.of({id: 'found', Component: ({query}) => (query.startsWith('hello') ? <section><ul><li><a href="#/room/found">Found</a></li></ul></section> : null)}),
  keyboardFeature,
  onMessage('Quote it', {keys: 'q'}),
  onMessage('Remove text', {destructive: true}),
  onMessage('hello, all gone', {destructive: true}),
  actionsFacet.of({about: 'room', id: 'mute', searchWords: 'mute', label: ({room: {name, notify: now}}) => `Turn notifications ${now === 'none' ? 'on' : 'off'} in ${name}`, run: ({room: {name}}) => done(`mute ${name}`)}),
  actionsFacet.of({about: 'person', id: 'ban', label: 'Ban', run: () => done('ban')}),
])
const real = (event: Event) => {
  Object.defineProperty(event, 'isTrusted', {value: true})
  return event
}
const press = (key: string, more: KeyboardEventInit = {}, isReal = true) => act(async () => {
  const event = new KeyboardEvent('keydown', {key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true, ...more})
  ;(document.activeElement ?? document.body).dispatchEvent(isReal ? real(event) : event)
})
const type = async (words: string) => act(async () => {
  const box = document.querySelector('input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, words)
  box.dispatchEvent(new Event('input', {bubbles: true}))
})
const offered = () => [...document.querySelectorAll('button.jump-to .room-name')].map(({textContent}) => textContent)
/** ⌘K while the message has the focus. */
const openOnMessage = async (extensions: Extensions | null = null, runtime = base) => {
  done.mockClear()
  asked.mockClear()
  location.hash = roomHref(ROOM)
  await act(async () => root.render(<AppProvider chat={wholeChat} runtime={runtime} extensions={extensions}>
    <section className="conversation"><div className="timeline"><ol><li className="message" data-id="one"><div className="bubble">hello</div></li></ol></div></section><Shortcuts />
  </AppProvider>))
  focusRow(document.querySelector('.message')!)
  await press('k', {ctrlKey: true})
  document.querySelector('input')!.focus()
}
afterEach(() => {
  messages = [{id: 'one', roomId: ROOM, body: 'hello'}]
  notify = 'all'
})

it('finds what can be done where someone was, shows its keys, and does it with Enter', async () => {
  await openOnMessage()
  expect(offered()).toEqual([])
  await type('quot')
  expect(offered()).toEqual(['Quote it'])
  expect(document.querySelector('button.jump-to kbd')!.textContent).toBe('Q')
  await press('Enter')
  expect(done.mock.calls.flat()).toEqual(['Quote it one'])
})

it('finds one by another word for it, with its words for this conversation, and none about people', async () => {
  await openOnMessage()
  await type('mute')
  expect(offered()).toEqual(['Turn notifications off in Lake'])
  await type('ban')
  expect(offered()).toEqual([])
})

it('leaves out what would be no use from there, such as itself', async () => {
  await openOnMessage()
  await type('conversation')
  expect(offered()).toEqual([])
  await type('keyboard')
  expect(offered()).toEqual(['Keyboard shortcuts'])
})

it('Enter doesn’t take what can’t be undone, until someone went to it', async () => {
  await openOnMessage()
  await type('remove')
  await press('Enter')
  expect(done).not.toHaveBeenCalled()
  await press('ArrowDown')
  expect(document.activeElement!.textContent).toContain('Remove text')
  await act(async () => void document.activeElement!.dispatchEvent(real(new MouseEvent('click', {bubbles: true}))))
  expect(done.mock.calls.flat()).toEqual(['Remove text one'])
})

it('does nothing for a press that no person made', async () => {
  await openOnMessage()
  await type('quot')
  await press('Enter', {}, false)
  await act(async () => document.querySelector<HTMLElement>('button.jump-to')?.click())
  expect(done).not.toHaveBeenCalled()
})

it('asks each once when it opens, not for each letter', async () => {
  await openOnMessage()
  const before = asked.mock.calls.length
  for (const words of ['q', 'qu', 'quo']) await type(words)
  expect(asked).toHaveBeenCalledTimes(before)
})

it('does nothing about a message that’s gone meanwhile, and says so', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await openOnMessage()
  await type('quot')
  messages = []
  await press('Enter')
  expect(done).not.toHaveBeenCalled()
  expect(document.querySelector('[role=alert]')!.textContent).toBe('That isn’t possible any more.')
})

it('doesn’t do the opposite of what it says if that changed meanwhile', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await openOnMessage()
  await type('mute')
  notify = 'none'
  await press('Enter')
  expect(done).not.toHaveBeenCalled()
  expect(document.querySelector('[role=alert]')!.textContent).toBe('That isn’t possible any more.')
})

const shownNames = () => [...document.querySelectorAll('.jump-results :is(a, button)')].map(({textContent}) => textContent)
it('leaves Enter to a message that was found, and puts that after what can’t be undone, so that nothing moves when it comes', async () => {
  await openOnMessage()
  await type('hello')
  expect(shownNames()).toEqual(['hello, all goneThe message, can’t be undone', 'Found'])
  await press('Enter')
  expect(location.hash).toBe('#/room/found')
})

it('goes with the arrows from what Enter takes: down to the next, and up to what it leaves out', async () => {
  const more = resolveFacetRuntimeSync([keyboardFeature, onMessage('hello, all gone', {destructive: true}),
    searchSectionsFacet.of({id: 'found', Component: () => <section><ul>{['one', 'two'].map(id => <li key={id}><a href={`#/room/${id}`}>{id}</a></li>)}</ul></section>})])
  await openOnMessage(null, more)
  await type('hello')
  const at = () => document.activeElement!.textContent
  expect(shownNames()).toEqual(['hello, all goneThe message, can’t be undone', 'one', 'two'])
  await press('ArrowDown')
  expect(at()).toBe('two')
  await press('ArrowDown')
  expect(at(), 'the end').toBe('two')
  await press('ArrowUp')
  expect(document.activeElement!.tagName, 'the box stands for the first').toBe('INPUT')
  await press('ArrowUp')
  expect(at()).toContain('all gone')
  await press('ArrowDown')
  expect(document.activeElement!.tagName).toBe('INPUT')
  await press('Enter')
  expect(location.hash).toBe('#/room/one')
  expect(done).not.toHaveBeenCalled()
})

it('does nothing for an Enter that belongs to an input method', async () => {
  await openOnMessage()
  await type('quot')
  await press('Enter', {isComposing: true})
  expect(done).not.toHaveBeenCalled()
  expect(document.querySelector('dialog')).not.toBeNull()
})

it('is closed by the time it does something, or nothing outside could take the focus', async () => {
  await openOnMessage()
  await type('quot')
  let wasOpen: boolean | undefined
  done.mockImplementationOnce(() => { wasOpen = document.querySelector('dialog[open]') !== null })
  await press('Enter')
  expect(wasOpen).toBe(false)
})

it('says in words what Enter doesn’t take, and why', async () => {
  await openOnMessage()
  await type('hello')
  const hint = document.getElementById(document.querySelector('input')!.getAttribute('aria-describedby')!)
  expect(hint!.textContent).toContain('arrow')
  await type('quot')
  expect(document.querySelector('input')!.hasAttribute('aria-describedby')).toBe(false)
})

const withExtension = () => {
  const layers = createLayers(base)
  const guard = createGuard({onlyIn: ROOM, watched: run => run(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('theirs', {kind: 'room', rooms: [ROOM]}, bring(({actionsFacet: actions}) => [
    actions.of({about: 'openRoom', id: 'x/greet', label: 'Greet', searchWords: 'hello turn', run: () => done('greeted')}),
    actions.of({about: 'openRoom', id: 'x/blank', label: ' \u200b\u3164', searchWords: 'hello', run: () => done('blank')}),
  ], 'room', guard, () => {}))
  return {layers, extensions: {layers} as unknown as Extensions}
}
it('puts what a room’s extension adds last, under a heading of its own, and leaves Enter to the rest', async () => {
  await openOnMessage(withExtension().extensions)
  await type('hello')
  const theirs = document.querySelector('[aria-label="From extensions of this conversation"]')!
  expect([...theirs.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['GreetThis conversation'])
  expect(shownNames()).toEqual(['hello, all goneThe message, can’t be undone', 'GreetThis conversation', 'Found'])
  await type('greet')
  await press('Enter')
  expect(done).not.toHaveBeenCalled()
  await press('ArrowDown')
  await act(async () => void document.activeElement!.dispatchEvent(real(new MouseEvent('click', {bubbles: true}))))
  expect(done.mock.calls.flat()).toEqual(['greeted'])
})

it('shows few of those that Enter leaves out, so that what it takes stays in sight, and the rest when asked', async () => {
  const many = (of: string, count: number, more: object = {}) => Array.from({length: count}, (_, i) => onMessage(`hello ${of} ${i + 1}`, more))
  const layers = createLayers(resolveFacetRuntimeSync([
    keyboardFeature, ...many('gone', 5, {destructive: true}),
    searchSectionsFacet.of({id: 'found', Component: () => <section><ul><li><a href="#/room/found">Found</a></li></ul></section>}),
  ]))
  const guard = createGuard({onlyIn: ROOM, watched: run => run(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  let count = 6
  const bringTheirs = () => layers.set('theirs', {kind: 'room', rooms: [ROOM]}, bring(({actionsFacet: actions}) => Array.from({length: count}, (_, i) =>
    actions.of({about: 'openRoom', id: `x/${i + 1}`, label: `hello theirs ${i + 1}`, run: () => {}})), 'room', guard, () => {}))
  bringTheirs()
  await openOnMessage({layers} as unknown as Extensions)
  await type('hello')
  const names = () => [...document.querySelectorAll('.jump-results .jump-to')].map(each => each.querySelector('.room-name')?.textContent ?? each.textContent)
  const few = ['hello gone 1', 'hello gone 2', 'More that can’t be undone', 'hello theirs 1', 'hello theirs 2', 'More']
  expect(names()).toEqual(few)
  for (let i = 0; i < 4; i++) await press('ArrowUp')
  expect(document.activeElement!.textContent).toBe('More that can’t be undone')
  await act(async () => (document.activeElement as HTMLElement).click())
  expect(names()).toEqual(['hello gone 1', 'hello gone 2', 'hello gone 3', 'hello gone 4', 'hello gone 5', ...few.slice(3)])
  expect(document.activeElement!.textContent, 'the arrows go on from there').toContain('hello gone 3')
  const tapFocused = (afterMs: number) => act(async () => {
    const click = Object.defineProperty(real(new MouseEvent('click', {bubbles: true, cancelable: true})), 'timeStamp', {value: performance.now() + afterMs})
    document.activeElement!.dispatchEvent(click)
  })
  passTime(HALF_TO_HALF_MS)
  await tapFocused(0)
  expect(done, 'the second half of a double tap was for the button').not.toHaveBeenCalled()
  const more = [...document.querySelectorAll<HTMLElement>('button.jump-to')].at(-1)!
  expect(more.textContent).toBe('More')
  await act(async () => more.click())
  expect(names()).toHaveLength(11)
  const seen: (string | null)[] = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this.textContent) })
  document.querySelector('input')!.focus()
  expect(seen, 'what Enter takes, after going elsewhere').toEqual(['Found'])
  await type('hell')
  expect(names()).toEqual(few)
  document.querySelector('input')!.focus()
  await press('Enter')
  expect(location.hash).toBe('#/room/found')
  count = 3
  bringTheirs()
  await openOnMessage({layers} as unknown as Extensions)
  await type('hello theirs')
  expect(names(), 'one more takes as much room as the button for it').toEqual(['hello theirs 1', 'hello theirs 2', 'hello theirs 3'])
  await type('hello gone')
  await press('ArrowUp')
  await act(async () => (document.activeElement as HTMLElement).click())
  await tapFocused(1000)
  expect(done.mock.calls.flat()).toEqual(['hello gone 3 one'])
})

it('does nothing of an extension that was switched off meanwhile', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {layers, extensions} = withExtension()
  await openOnMessage(extensions)
  await type('greet')
  await act(async () => layers.drop('theirs'))
  await act(async () => void document.querySelector('button.jump-to')!.dispatchEvent(real(new MouseEvent('click', {bubbles: true}))))
  expect(done).not.toHaveBeenCalled()
  expect(document.querySelector('[role=alert]')!.textContent).toBe('That isn’t possible any more.')
})

it('puts a person’s own after achat’s, under a heading of their own, and keeps the order also with other keys', async () => {
  const layers = createLayers(base)
  const guard = createGuard({onlyIn: null, watched: run => run(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('mine', {kind: 'person', rooms: null}, bring(({actionsFacet: actions, shortcutKeysFacet: keys, change}) => [
    actions.of({about: 'app', id: 'toys', label: 'Keyboard toys', run: () => done('toys')}),
    change(actions, 'Quote it', original => ({...original, label: 'Keyboard quote'})),
    keys.of({id: 'Quote it', keys: 'j'}),
  ], 'person', guard, () => {}))
  await openOnMessage({layers} as unknown as Extensions)
  await type('keyboard')
  expect(shownNames()).toEqual(['Keyboard shortcutsCtrl+/', 'Keyboard quoteThe messageJ', 'Keyboard toys'])
  expect(document.querySelector('[aria-label="From your extensions"] button')!.textContent).toBe('Keyboard toys')
})

it('switches off an extension that takes long for all of its actions together', async () => {
  const onSlow = vi.fn()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const layers = createLayers(base)
  const guard = createGuard({onlyIn: ROOM, watched: run => run(), tell: () => {}, onSlow, onBroken: () => {}})
  const applies = vi.fn(() => { now += 150; return true })
  layers.set('theirs', {kind: 'room', rooms: [ROOM]}, bring(({actionsFacet: actions}) => Array.from({length: 20}, (_, i) => actions.of({about: 'openRoom', id: `x/${i}`, label: 'Slow', applies, run: () => {}})), 'room', guard, () => {}))
  await openOnMessage({layers} as unknown as Extensions)
  vi.mocked(performance.now).mockRestore()
  expect(onSlow).toHaveBeenCalledOnce()
  expect(applies.mock.calls.length).toBeLessThan(6)
})

it('takes the one people mean by “new” first', async () => {
  const start = resolveFacetRuntimeSync([keyboardFeature, spacesFeature, startChatFeature])
  location.hash = roomHref(ROOM)
  await act(async () => root.render(<AppProvider chat={wholeChat} runtime={start}><section className="conversation" /><Shortcuts /></AppProvider>))
  await press('k', {ctrlKey: true})
  await type('new')
  expect(offered()).toEqual(['New chat', 'New group', 'New space'])
})

it('takes a person’s own action with Enter, which can open something a moment later', async () => {
  const layers = createLayers(base)
  const guard = createGuard({onlyIn: null, watched: run => run(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  let go = () => {}
  layers.set('mine', {kind: 'person', rooms: null}, bring(({actionsFacet: actions}) => actions.of({about: 'app', id: 'weather', label: 'Weather', run: async ({show}) => {
    await new Promise<void>(resolve => { go = resolve })
    show({label: 'Sunny', Component: () => null})
  }}), 'person', guard, () => {}))
  await openOnMessage({layers} as unknown as Extensions)
  await type('weather')
  await press('Enter')
  document.body.appendChild(document.createElement('textarea')).focus() // where the browser puts it back, and nobody writes
  await act(async () => go())
  expect([...document.querySelectorAll('dialog')].map(sheet => sheet.getAttribute('aria-label'))).toEqual(['Sunny'])
})

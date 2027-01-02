import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import type {Composers} from '../composers'
import {AppProvider, useSheets, useShownRooms, useViewIn} from '../context'
import {actionsFacet} from '../extensionPoints'
import {leaveOlderPlace} from '../leave'
import {aroundHref, goInstead, messageHref, panelHref, readRoute, recoveryHref, roomHref, settingsHref, threadHref, useRoute} from '../route'
import {HALF_TO_HALF_MS, passTime, stopClock} from '../settled.testing'
import {Sheet} from '../Sheet'
import {createSheets, type Sheets} from '../sheets'
import {stayOpen} from '../stayOpen'
import {Shortcuts} from '.'
import {GO_TO_NEWEST} from './focus'
import {hereAt, whileHere} from './place'
import {isSecondEnter} from './typing'
import {shellShortcuts} from './shell'

// What keys do in a page that has the shell's landmarks, without a real conversation.

const [ROOM, NEXT] = ['!a:x', '!b:x']
const done = vi.fn<(what: string) => void>()
/** Conversations with something unread. */
let news: string[] = []
const chat = standIn({
  rooms: () => [], room: id => ({invited: false, unread: news.includes(id) ? 1 : 0}), reading: {markRead: async () => done('read')}, threads: {here: null, in: () => threadChat}, around: {here: null, in: (): ChatApi => chat},
  messages: () => ['one', 'two'].map(id => ({id, roomId: ROOM, body: id})),
})
const threadChat = standIn({...chat, threads: {here: '$t'}})
let ready: PromiseWithResolvers<void>
const Words = () => <input />
const runtime = resolveFacetRuntimeSync([
  shellShortcuts,
  actionsFacet.of({about: 'message', id: 'edit', label: 'Edit', keys: 'e', run: ({message: {id}}) => done(`edit ${id}`)}),
  actionsFacet.of({about: 'app', id: 'over', label: 'Over', keys: 'F2', overSheets: true, run: () => done('over')}),
  actionsFacet.of({about: 'app', id: 'held', label: 'Held', keys: 'Mod+h', run: () => done('once')}),
  actionsFacet.of({about: 'openRoom', id: 'again', label: 'Again', keys: 'Mod+y', repeats: true, run: ({roomId}) => done(`again in ${roomId}`)}),
  actionsFacet.of({about: 'message', id: 'again-on', label: 'Again on a message', keys: 'Mod+y', repeats: true, run: ({message}) => done(`again on ${message.id}`)}),
  actionsFacet.of({about: 'app', id: 'anywhere', label: 'Anywhere', keys: 'Mod+i', repeats: true, run: ({chat: given, open, roomId}) => {
    done(`app ${given === chat}`)
    if (roomId === ROOM) open(roomHref(NEXT))
  }}),
  actionsFacet.of({about: 'room', id: 'any', label: 'Any', keys: 'Mod+m', run: ({chat: given}) => done(`room ${given === chat}`)}),
  actionsFacet.of({about: 'openRoom', id: 'open', label: 'Open', keys: 'Mod+n', run: ({chat: given, threadId}) => done(`open ${given === chat} ${threadId}`)}),
  actionsFacet.of({about: 'writing', id: 'writing', label: 'Writing', keys: 'Mod+q', run: ({chat: given, threadId}) => done(`writing ${given === chat} ${threadId}`)}),
  actionsFacet.of({about: 'openRoom', id: 'both', label: 'Both', keys: 'Mod+p', run: async ({open, show}) => {
    open(roomHref(NEXT))
    await ready.promise
    show({label: 'There', Component: () => <p>…</p>})
  }}),
  actionsFacet.of({about: 'openRoom', id: 'at-once', label: 'At once', keys: 'Mod+o', run: ({open, show}) => {
    open(roomHref(NEXT))
    show({label: 'At once', Component: () => <p>…</p>})
  }}),
  actionsFacet.of({about: 'openRoom', id: 'at-message', label: 'At a message', keys: 'Mod+g', run: ({open, show}) => {
    open(messageHref(NEXT, '$m'))
    show({label: 'At a message', Component: () => <p>…</p>})
  }}),
  actionsFacet.of({about: 'app', id: 'elsewhere', label: 'Elsewhere', keys: 'Mod+b', run: async ({open}) => {
    await ready.promise
    open(roomHref(ROOM))
  }}),
  actionsFacet.of({about: 'openRoom', id: 'away', label: 'Away', keys: 'Mod+u', run: async ({open}) => {
    await ready.promise
    open(roomHref(ROOM))
  }}),
  actionsFacet.of({about: 'openRoom', id: 'sheet', label: 'Sheet', keys: 'Mod+k', run: ({show}) => show({label: 'Sheet', Component: () => <p>…</p>})}),
  actionsFacet.of({about: 'openRoom', id: 'later', label: 'Later', keys: 'Mod+l', run: async ({show}) => {
    await ready.promise
    show({label: 'Later', Component: () => <p>…</p>})
  }}),
  actionsFacet.of({about: 'openRoom', id: 'twice', label: 'Twice', keys: 'Mod+t', run: async ({show}) => {
    show({label: 'Searching', Component: Words})
    await ready.promise
    show({label: 'Found', Component: Words})
  }}),
  actionsFacet.of({about: 'openRoom', id: 'fails', label: 'Fails', keys: 'Mod+j', run: async () => { throw new Error('No connection') }}),
])

let shown: string[]
let sheets: Sheets
let viewIn: ReturnType<typeof useViewIn>
const Page = ({sheet}: {sheet: boolean}) => {
  sheets = useSheets()
  viewIn = useViewIn()
  useShownRooms().current = shown
  const {roomId, threadId} = useRoute()
  return (
    <>
      <nav><ul className="rooms"><li><a href={roomHref(ROOM)}>A</a></li><li><a href={roomHref(NEXT)}>B</a></li></ul></nav>
      <div className="room" data-room={roomId ?? undefined} data-thread={threadId ?? undefined}>
        <section className="conversation">
          <div className="timeline"><ol>{['one', 'two'].map(id => <li key={id} className="message" data-id={id} data-sender="Alice"><div className="bubble">{id}</div></li>)}</ol></div>
          <footer className="composer"><textarea /></footer>
        </section>
        <section className="thread"><footer className="composer"><textarea aria-label="thread" /></footer></section>
      </div>
      {sheet && <Sheet label="Open" onClose={() => {}}>{() => <p>…</p>}</Sheet>}
      <Shortcuts />
    </>
  )
}

const restored = vi.fn()
const placeHere = () => hereAt({
  target: box(), route: readRoute(location.hash), wholeChat: chat, rooms: [],
  viewIn: () => ({chat, composers: {read: () => ({mode: null}), restore: restored, start: () => {}} as unknown as Composers}),
})

let root: Root
const render = (sheet = false) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Page sheet={sheet} /></AppProvider>))
const box = () => document.querySelector('textarea')!
/** Whether the browser is kept from doing something with it. */
const press = async (key: string, more: KeyboardEventInit = {}, isReal = true) => {
  const event = Object.defineProperty(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more}), 'isTrusted', {value: isReal})
  await act(async () => { document.activeElement!.dispatchEvent(event) })
  return event.defaultPrevented
}
/** Of the sheet that's open. */
const label = () => document.querySelector('dialog')?.getAttribute('aria-label')
const focused = () => document.activeElement?.textContent
/** As the browser says of typing, pasting, cutting, dictation and signs with AltGr alike. */
const write = (isReal = true) => act(async () => {
  document.activeElement!.dispatchEvent(Object.defineProperty(new Event('input', {bubbles: true}), 'isTrusted', {value: isReal}))
})

beforeEach(async () => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  done.mockClear()
  ;[shown, news] = [[ROOM, NEXT], []]
  ready = Promise.withResolvers()
  location.hash = roomHref(ROOM)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await render()
  box().focus()
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('letters act on a message that keys went to, and are letters anywhere else', async () => {
  expect(await press('e')).toBe(false)
  expect(done).not.toHaveBeenCalled()
  await press('F6', {shiftKey: true})
  expect(focused()).toBe('two')
  const row = document.activeElement!
  expect([row.getAttribute('aria-label'), row.getAttribute('aria-labelledby')]).toEqual(['Alice', `${row.id} ${row.querySelector('.bubble')!.id}`])
  await press('ArrowUp')
  expect(await press('e')).toBe(true)
  expect(done.mock.calls).toEqual([['edit one']])
})

/** Puts the rows of a conversation somewhere on a screen that shows what's above 100. */
const layOut = (tops: readonly number[]) => {
  const at = (element: Element, top: number, bottom: number) => { element.getBoundingClientRect = () => ({top, bottom}) as DOMRect }
  at(document.querySelector('.timeline')!, 0, 100)
  document.querySelectorAll('.timeline .message').forEach((row, i) => at(row, tops[i], tops[i] + 40))
}

it('the arrow up in an empty text box goes to the last message, where letters act on it, and the arrow down leads back', async () => {
  expect(await press('ArrowUp')).toBe(true)
  expect(focused()).toBe('two')
  await press('e')
  expect(done.mock.calls).toEqual([['edit two']])
  await press('ArrowUp')
  expect(focused()).toBe('one')
  await press('ArrowDown')
  await press('ArrowDown')
  expect(document.activeElement).toBe(box())
})

it('that’s the last one on the screen, and not the one that had the focus before', async () => {
  layOut([20, 120])
  await press('ArrowUp')
  expect(focused(), 'the other one is further down').toBe('one')
  await press('Escape')
  layOut([-20, 60])
  await press('ArrowUp')
  expect(focused()).toBe('two')
  await press('ArrowUp')
  await press('Escape')
  await press('F6', {shiftKey: true})
  expect(focused(), 'another key leads back to where one was').toBe('one')
})

it('in a thread, that’s the last one in there', async () => {
  const [thread, timeline] = [document.querySelector('.thread')!, document.querySelector('.timeline')!.cloneNode(true) as Element]
  timeline.querySelectorAll('.bubble').forEach(bubble => { bubble.textContent += ' in the thread' })
  thread.prepend(timeline)
  thread.querySelector('textarea')!.focus()
  await press('ArrowUp')
  expect(focused()).toBe('two in the thread')
})

it('leaves the arrow up to the browser where there’s something in the text box, or no message', async () => {
  const isLeftAlone = async () => !await press('ArrowUp') && document.activeElement === box()
  box().value = ' '
  expect(await isLeftAlone(), 'a text').toBe(true)
  box().value = ''
  const {composers} = viewIn(ROOM, null)
  await act(async () => composers.start(ROOM, {id: 'reply', label: 'Replying', message: {roomId: ROOM} as Message}))
  expect(await isLeftAlone(), 'an answer that’s begun').toBe(true)
  await act(async () => composers.finish(ROOM))
  const timeline = document.querySelector<HTMLElement>('.timeline')!
  timeline.dataset.opening = ''
  expect(await isLeftAlone(), 'messages that nobody sees yet').toBe(true)
  expect(timeline.querySelector('[tabindex]')).toBeNull()
  delete timeline.dataset.opening
  const rows = timeline.querySelector('ol')!
  const messages = [...rows.children]
  rows.replaceChildren()
  expect(await isLeftAlone(), 'it would lead to the list of conversations').toBe(true)
  rows.replaceChildren(...messages)
  expect(await isLeftAlone()).toBe(false)
})

it('leaves it to the browser in the text for files, too', async () => {
  const caption = document.querySelector('.composer')!.appendChild(document.createElement('dialog')).appendChild(document.createElement('textarea'))
  caption.focus()
  expect(await press('ArrowUp')).toBe(false)
  expect(document.activeElement).toBe(caption)
})

it('a press on a message ends that, so the next letter doesn’t act on it', async () => {
  await press('F6', {shiftKey: true})
  document.querySelector('.message')!.dispatchEvent(new Event('pointerdown', {bubbles: true}))
  await press('e')
  expect(done).not.toHaveBeenCalled()
})

it('leaves alone what no person pressed', async () => {
  await press('h', {ctrlKey: true}, false)
  expect(done).not.toHaveBeenCalled()
})

it('leaves alone what an input method is composing', async () => {
  await press('h', {ctrlKey: true, isComposing: true})
  await press('h', {ctrlKey: true, keyCode: 229})
  expect(done).not.toHaveBeenCalled()
})

it('Escape goes from a message to the text box, and there marks the conversation as read', async () => {
  await press('F6', {shiftKey: true})
  await press('Escape')
  expect(document.activeElement).toBe(box())
  expect(done).not.toHaveBeenCalled()
  await press('Escape')
  expect(done.mock.calls).toEqual([['read']])
})

const whenAsked = () => document.querySelector('.conversation .timeline')!.addEventListener(GO_TO_NEWEST, () => done('newest'), {once: true})
it('Escape leaves older messages, and marks nothing as read there', async () => {
  history.replaceState(null, '', aroundHref(roomHref(NEXT), '$old'))
  whenAsked()
  box().focus()
  await press('Escape')
  expect(done.mock.calls).toEqual([['newest']])
  leaveOlderPlace()
  passTime(HALF_TO_HALF_MS)
  await press('Escape')
  expect(done.mock.calls, 'the second half of a double press').toEqual([['newest']])
})

it('Escape stays at older messages where it’s for something else', async () => {
  history.replaceState(null, '', aroundHref(roomHref(ROOM), '$old'))
  whenAsked()
  const field = document.body.appendChild(document.createElement('input'))
  field.value = 'Lunch'
  field.focus()
  await press('Escape')
  field.remove()
  expect(done).not.toHaveBeenCalled()
})

it('Escape lets go of a message also where a warning stands in place of the text box', async () => {
  await press('F6', {shiftKey: true})
  document.querySelector('.composer')!.remove()
  await press('Escape')
  await press('e')
  expect(done).not.toHaveBeenCalled()
  await press('Escape')
  expect(done.mock.calls).toEqual([['read']])
})

it('Escape closes what’s over the conversation, but not over something that’s written in there', async () => {
  const over = panelHref(ROOM, 'about')
  location.hash = over
  const field = document.body.appendChild(document.createElement('input'))
  field.focus()
  field.value = 'Lunch'
  expect(await press('Escape')).toBe(false)
  expect(location.hash).toBe(over)
  field.value = ''
  expect(await press('Escape')).toBe(true)
  expect(location.hash).toBe(roomHref(ROOM))
})

it('leaves a page beside the conversation open while someone is in that, and gets to both', async () => {
  const about = panelHref(ROOM, 'about')
  location.hash = about
  const room = document.body.appendChild(Object.assign(document.createElement('div'), {className: 'room'}))
  const panel = room.appendChild(Object.assign(document.createElement('section'), {className: 'panel beside'}))
  const button = panel.appendChild(document.createElement('button'))
  document.querySelector<HTMLElement>('.thread')!.toggleAttribute('inert', true) // it's under that
  await press('Escape')
  expect(done.mock.calls).toEqual([['read']])
  expect(location.hash).toBe(about)
  await press('F6', {shiftKey: true})
  expect(focused()).toBe('two')
  await press('Escape')
  expect([location.hash, document.activeElement]).toEqual([about, box()])
  await press('F6')
  expect(document.activeElement).toBe(button)
  await press('F6', {shiftKey: true})
  expect(document.activeElement).toBe(box())
  await press('F6')
  const timeline = document.querySelector<HTMLElement>('.timeline')!
  timeline.dataset.away = ''
  const canGoToNewest = () => runtime.read(actionsFacet).find(({id}) => id === 'newest')!.applies!({} as never)
  expect(canGoToNewest()).toBe(true)
  panel.classList.remove('beside')
  expect(canGoToNewest(), 'nobody sees where that would lead').toBe(false)
  panel.classList.add('beside')
  delete timeline.dataset.away
  await press('Escape')
  expect(location.hash).toBe(roomHref(ROOM))
  location.hash = about
  box().focus()
  await press('.', {ctrlKey: true})
  expect(location.hash).toBe(roomHref(ROOM))
})

it('does it once for as long as the keys are held', async () => {
  await press('h', {ctrlKey: true})
  expect(await press('h', {ctrlKey: true, repeat: true})).toBe(true)
  expect(done.mock.calls).toEqual([['once']])
})

it('Enter that’s held presses nothing that has the focus by then, and still makes new lines', async () => {
  const button = document.body.appendChild(document.createElement('button'))
  button.focus()
  expect(await press('Enter')).toBe(false)
  expect(await press('Enter', {repeat: true})).toBe(true)
  await render(true)
  const inSheet = document.querySelector('dialog')!.appendChild(document.createElement('input'))
  inSheet.focus()
  expect(await press('Enter', {repeat: true})).toBe(true)
  box().focus()
  expect(await press('Enter', {repeat: true})).toBe(false)
})

it('does nothing under a sheet, except with keys that are for what’s in there, too, and then it stays open', async () => {
  await render(true)
  expect(await press('h', {ctrlKey: true})).toBe(false)
  expect(await press('F2')).toBe(true)
  expect(done.mock.calls).toEqual([['over']])
  expect(document.querySelector('dialog')!.open).toBe(true)
})

it('leaves alone what something else took, and what AltGr writes', async () => {
  box().onkeydown = event => event.preventDefault()
  await press('h', {ctrlKey: true})
  box().onkeydown = null
  const writes = vi.spyOn(KeyboardEvent.prototype, 'getModifierState').mockImplementation(name => name === 'AltGraph')
  await press('h', {ctrlKey: true})
  writes.mockRestore()
  expect(done).not.toHaveBeenCalled()
})

it('a sheet closes with the keys that opened it, once they’re pressed again', async () => {
  const sheet = () => document.querySelector('dialog[open]')
  await press('k', {ctrlKey: true})
  expect(sheet()).not.toBeNull()
  await press('k', {ctrlKey: true, repeat: true})
  await press('j', {ctrlKey: true})
  expect(sheet()).not.toBeNull()
  await press('k', {ctrlKey: true})
  expect(sheet()).toBeNull()
})

/** Opens a sheet and closes it, but the browser doesn't tell that yet. Returns what tells it. */
const closeUntold = async () => {
  await press('k', {ctrlKey: true})
  const dialog = document.querySelector('dialog')!
  const hold = (event: Event) => event.stopImmediatePropagation()
  addEventListener('close', hold, true)
  await press('k', {ctrlKey: true})
  removeEventListener('close', hold, true)
  expect(dialog.open).toBe(false)
  expect(dialog.isConnected).toBe(true)
  return () => void dialog.dispatchEvent(new Event('close'))
}

it('a sheet opens again also before the browser has told that it closed', async () => {
  const tell = await closeUntold()
  await press('k', {ctrlKey: true})
  await act(async () => tell())
  expect(document.querySelector('dialog')?.open).toBe(true)
  await press('k', {ctrlKey: true})
  expect(document.querySelector('dialog')).toBeNull()
})

it('and so does one that comes a while after its keys', async () => {
  const tell = await closeUntold()
  await press('l', {ctrlKey: true})
  await act(async () => {
    ready.resolve()
    await ready.promise
    await Promise.resolve()
    tell()
  })
  expect(label()).toBe('Later')
  expect(document.querySelector('dialog')?.open).toBe(true)
})

it('a sheet that changes while it’s open keeps what was typed in it', async () => {
  await press('t', {ctrlKey: true})
  document.querySelector('input')!.value = 'words'
  await act(async () => ready.resolve())
  expect(label()).toBe('Found')
  expect(document.querySelector('input')!.value).toBe('words')
})

it('leads nowhere while a new recovery key is on the screen', async () => {
  const saved = stayOpen()
  location.hash = recoveryHref
  await press('h', {ctrlKey: true})
  expect(done).not.toHaveBeenCalled()
  saved()
  await press('h', {ctrlKey: true})
  expect(done).toHaveBeenCalled()
})

it('does nothing under something that’s open over the page', async () => {
  await render(true)
  await press('h', {ctrlKey: true})
  expect(done).not.toHaveBeenCalled()
})

it('a press that closed what it was in isn’t for the page under it', async () => {
  await render(true)
  const dialog = document.querySelector('dialog')!
  dialog.onkeydown = () => dialog.close()
  await act(async () => { dialog.dispatchEvent(new KeyboardEvent('keydown', {key: 'h', ctrlKey: true, bubbles: true, cancelable: true})) })
  expect(dialog.open).toBe(false)
  expect(done).not.toHaveBeenCalled()
})

it('goes to the next conversation in the list with ⌥ or Alt, and with ⇧ to the next with something new, around the end', async () => {
  const [THIRD, LAST] = ['!c:x', '!d:x']
  shown = [ROOM, NEXT, THIRD, LAST]
  vi.spyOn(KeyboardEvent.prototype, 'getModifierState').mockReturnValue(false) // jsdom takes any Alt for AltGr
  await render()
  const after = async (key: 'ArrowDown' | 'ArrowUp', shiftKey = false) => {
    await press(key, {altKey: true, shiftKey})
    return readRoute(location.hash).roomId
  }
  expect([await after('ArrowDown'), await after('ArrowDown'), await after('ArrowUp'), await after('ArrowUp'), await after('ArrowUp')]).toEqual([NEXT, THIRD, NEXT, ROOM, ROOM])
  expect(await after('ArrowDown', true), 'nothing is new').toBe(ROOM)
  news = [NEXT, LAST]
  expect([await after('ArrowDown', true), await after('ArrowDown', true), await after('ArrowDown', true)]).toEqual([NEXT, LAST, NEXT])
  news = [THIRD, LAST]
  expect([await after('ArrowUp', true), await after('ArrowUp', true), await after('ArrowUp', true)]).toEqual([LAST, THIRD, LAST])
})

it('goes to a conversation by its place in the list, and keeps the browser from its tabs where there’s none', async () => {
  await press('2', {code: 'Digit2', ctrlKey: true})
  expect(location.hash).toBe(roomHref(NEXT))
  expect(await press('7', {code: 'Digit7', ctrlKey: true})).toBe(true)
  expect(location.hash).toBe(roomHref(NEXT))
})

it('says why something didn’t work', async () => {
  await press('j', {ctrlKey: true})
  expect(document.querySelector('[role=alert]')?.textContent).toBe('No connection')
})

it('puts words in the text box they were meant for, or in its draft when that’s gone', async () => {
  const [first, late] = [placeHere(), placeHere()]
  first.means.write('hello')
  expect(box().value).toBe('hello')
  const other = document.body.appendChild(document.createElement('textarea'))
  const old = box()
  old.remove()
  other.focus()
  late.means.write('secret')
  expect([other.value, old.value]).toEqual(['', 'hello'])
  expect(restored).toHaveBeenCalledWith(ROOM, {body: 'secret'}, null)
})

it('a change to what was written doesn’t undo what was written since', () => {
  const {means} = placeHere()
  box().value = 'more'
  means.rewrite({text: '', start: 0, end: 0})
  expect(box().value).toBe('more')
})

it('goes on while keys are held only with what they began, where they began', async () => {
  const hold = (more: KeyboardEventInit = {}) => press('y', {ctrlKey: true, repeat: true, ...more})
  await press('y', {ctrlKey: true})
  await hold()
  expect(done.mock.calls.flat()).toEqual([`again in ${ROOM}`, `again in ${ROOM}`])
  location.hash = roomHref(NEXT)
  await hold()
  await hold()
  expect(done, 'not in the next conversation').toHaveBeenCalledTimes(2)
  await press('y', {ctrlKey: true})
  expect(done.mock.lastCall).toEqual([`again in ${NEXT}`])
  await press('F9')
  await hold()
  expect(done, 'nor after another key').toHaveBeenCalledTimes(3)
  await press('F6', {shiftKey: true})
  await press('y', {ctrlKey: true})
  expect(done.mock.lastCall).toEqual(['again on two'])
  box().focus()
  await hold()
  expect(done, 'nor with something else that has the same keys').toHaveBeenCalledTimes(4)
})

it('leads nobody away, and opens nothing, where they have gone since', async () => {
  await press('u', {ctrlKey: true})
  await press('l', {ctrlKey: true})
  await act(async () => { location.hash = roomHref(NEXT) })
  await act(async () => ready.resolve())
  expect(readRoute(location.hash).roomId).toBe(NEXT)
  expect(document.querySelector('dialog')).toBeNull()
})

const threadBox = () => document.querySelector<HTMLTextAreaElement>('.thread textarea')!
it('goes on while keys are held not from a room into its thread, and anywhere with what’s about all of achat', async () => {
  location.hash = threadHref(ROOM, '$t')
  box().focus()
  await press('y', {ctrlKey: true})
  threadBox().focus()
  await press('y', {ctrlKey: true, repeat: true})
  expect(done).toHaveBeenCalledTimes(1)
  await press('i', {ctrlKey: true})
  expect(readRoute(location.hash).roomId).toBe(NEXT)
  await press('i', {ctrlKey: true, repeat: true})
  expect(done).toHaveBeenCalledTimes(3)
})

it('gives what’s about the conversation the chat of its thread, and what’s about any or all of achat the whole one', async () => {
  location.hash = threadHref(ROOM, '$t')
  threadBox().focus()
  for (const key of ['n', 'q', 'm', 'i']) await press(key, {ctrlKey: true})
  expect(done.mock.calls.flat()).toEqual(['open false $t', 'writing false $t', 'room true', 'app true'])
})

/** The browser tells of a new address a moment later. Call it before that changes. */
const told = () => {
  const change = new Promise(resolve => addEventListener('hashchange', resolve, {once: true}))
  return () => act(() => change)
}
const goTo = async (href: string) => {
  const isTold = told()
  location.hash = href
  await isTold()
}
it('opens something late in the same conversation, also after a thread was opened, and where the action led itself', async () => {
  await press('l', {ctrlKey: true})
  await goTo(threadHref(ROOM, '$t'))
  await act(async () => ready.resolve())
  expect(label()).toBe('Later')
  await goTo(roomHref(ROOM))
  expect(document.querySelector('dialog'), 'and it goes with the next address').toBeNull()
  ready = Promise.withResolvers()
  const isThere = told()
  await press('p', {ctrlKey: true})
  await isThere()
  await act(async () => ready.resolve())
  expect(readRoute(location.hash).roomId).toBe(NEXT)
  expect(label()).toBe('There')
})

it('keeps a sheet that’s shown right after going somewhere, until the next address', async () => {
  let isThere = told()
  await press('o', {ctrlKey: true})
  await isThere()
  expect([readRoute(location.hash).roomId, label()]).toEqual([NEXT, 'At once'])
  await goTo(roomHref(ROOM))
  expect(label()).toBeUndefined()
  isThere = told()
  await press('g', {ctrlKey: true})
  await isThere()
  expect(label()).toBe('At a message')
  await act(async () => goInstead(threadHref(NEXT, '$t')))
  expect(label(), 'the address of a message leads on by itself').toBe('At a message')
  await goTo(roomHref(NEXT))
  expect(label()).toBeUndefined()
  isThere = told()
  await press('g', {ctrlKey: true})
  await isThere()
  await goTo(roomHref(ROOM))
  expect(label(), 'that isn’t where it leads').toBeUndefined()
})

const line = () => document.querySelector('.missed')
const later = (ms = 300) => act(async () => vi.advanceTimersByTime(ms))
/** It comes a moment later, once nothing is open. */
const isOffered = async () => {
  await later()
  expect(line()).not.toBeNull()
}
/** A tap right after it came was meant for what was there before. */
const pressLine = (afterMs = 1000) => act(async () => {
  const click = new MouseEvent('click', {bubbles: true, cancelable: true})
  line()!.querySelector('button')!.dispatchEvent(Object.defineProperty(click, 'timeStamp', {value: performance.now() + afterMs}))
})
it('says that there’s something to see when it comes while somebody writes, and shows it when they want', async () => {
  await press('l', {ctrlKey: true})
  await write()
  await act(async () => ready.resolve())
  expect(label()).toBeUndefined()
  await isOffered()
  expect(line()!.textContent).toContain('“Later” is ready')
  await pressLine(0)
  expect(label()).toBeUndefined()
  await pressLine()
  expect(label()).toBe('Later')
  expect(line()).toBeNull()
})

it('offers to go where a late action leads, unless they’re there', async () => {
  await press('u', {ctrlKey: true}) // to this room
  await goTo(roomHref(NEXT))
  await act(async () => ready.resolve())
  await isOffered()
  expect(readRoute(location.hash).roomId).toBe(NEXT)
  await pressLine()
  expect(readRoute(location.hash).roomId).toBe(ROOM)
  expect(line()).toBeNull()
  ready = Promise.withResolvers()
  box().focus()
  await press('u', {ctrlKey: true})
  await write()
  await act(async () => ready.resolve())
  expect(line()).toBeNull()
})

it('goes after a while, which begins once nothing is open over it', async () => {
  await press('l', {ctrlKey: true})
  await render(true)
  await act(async () => ready.resolve())
  await later(60_000)
  expect(line(), 'a screen reader wouldn’t say it, and nobody could press it').toBeNull()
  await render()
  await later(9000)
  expect(line()).not.toBeNull()
  await later(2000)
  expect(line()).toBeNull()
})

it('doesn’t stay longer for an action that goes on and on, and a second tap doesn’t answer the next offer', async () => {
  const means = whileHere(placeHere().means, sheets)
  await write()
  const offer = (name: string) => act(async () => means.show({label: name, Component: () => <p>…</p>}))
  await offer('First')
  await later(8000)
  passTime(8000)
  await offer('Second')
  expect(line()!.textContent).toContain('Second')
  await pressLine(0)
  expect(label()).toBeUndefined()
  await later(3000)
  expect(line()).toBeNull()
})

it('goes when somebody does the same again and sees it that way', async () => {
  await press('l', {ctrlKey: true})
  await write()
  await act(async () => ready.resolve())
  await isOffered()
  await press('k', {ctrlKey: true})
  expect(label()).toBe('Sheet')
  await press('k', {ctrlKey: true})
  await isOffered() // still, after something else
  await press('l', {ctrlKey: true})
  expect(label()).toBe('Later')
  await press('l', {ctrlKey: true})
  expect(label()).toBeUndefined()
  await later() // it isn't there under a sheet anyway
  expect(line()).toBeNull()
})

it('isn’t offered again by an action that goes on showing the same', async () => {
  const means = whileHere(placeHere().means, sheets)
  await write()
  const offer = (name: string) => act(async () => means.show({label: name, Component: () => <p>…</p>}))
  await offer('Same')
  await later(9000)
  const first = line()
  await offer('Same')
  expect(line(), 'nor said again').toBe(first)
  await later(2000)
  await offer('Same')
  await later(1000)
  expect(line()).toBeNull()
  await offer('Another')
  await later(1000)
  expect(line()!.textContent).toContain('Another')
})

it.each(['nothing', 'the closed sheet'])('gives the focus to the text box after a sheet, if what had it is gone and %s has it', async what => {
  const isThere = told()
  await press('o', {ctrlKey: true}) // goes to another conversation, and shows a sheet there
  await isThere()
  const dialog = document.querySelector('dialog')!
  dialog.tabIndex = -1
  if (what === 'nothing') (document.activeElement as HTMLElement).blur()
  else dialog.focus()
  expect(document.activeElement).toBe(what === 'nothing' ? document.body : dialog)
  await act(async () => document.querySelector('dialog')!.close())
  expect(document.activeElement).toBe(box())
})

it.each([
  ['the thread beside it', threadHref(ROOM, '$t')], ['a panel over it', panelHref(ROOM, 'about')],
])('takes the focus to no other place than where somebody was: %s', async (_, href) => {
  await goTo(href)
  box().focus()
  box().blur() // a click on a message
  await press('k', {ctrlKey: true})
  await press('k', {ctrlKey: true})
  expect(label()).toBeUndefined()
  expect(document.activeElement).toBe(href.includes('about') ? document.body : box())
})

it('offers the next place, too, when an action leads to two', async () => {
  const means = whileHere(placeHere().means, sheets)
  await write()
  await act(async () => means.open(roomHref(NEXT)))
  await act(async () => sheets.dismiss())
  await act(async () => means.open(settingsHref))
  await isOffered()
  await pressLine()
  expect(readRoute(location.hash).screen).toBe('settings')
})

it('leaves an offer alone when another action shows a sheet of the same name', async () => {
  const [one, other] = ['one', 'other'].map(id => whileHere(placeHere().means, sheets, {id, here: placeHere()}))
  const sheet = {label: 'Translation', Component: () => <p>…</p>}
  await write()
  await act(async () => one.show(sheet))
  box().blur()
  await act(async () => other.show(sheet))
  expect(sheets.missed()?.words).toContain('Translation')
})

it('goes back to the conversation that a sheet is about before it shows that', async () => {
  await press('l', {ctrlKey: true})
  await goTo(roomHref(NEXT))
  await act(async () => ready.resolve())
  await isOffered()
  const isThere = told()
  await pressLine()
  await isThere()
  expect([readRoute(location.hash).roomId, label()]).toEqual([ROOM, 'Later'])
})

it('counts as there once somebody went where it led', async () => {
  const means = whileHere(placeHere().means, sheets)
  await goTo(roomHref(NEXT))
  await act(async () => means.open(settingsHref))
  await isOffered()
  const isThere = told()
  await pressLine()
  await isThere()
  await act(async () => means.show({label: 'There', Component: () => <p>…</p>}))
  expect(label()).toBe('There')
})

it('doesn’t take what’s typed in a sheet for writing in the conversation', async () => {
  await press('t', {ctrlKey: true})
  document.querySelector('input')!.focus()
  const means = whileHere(placeHere().means, sheets)
  await write()
  await act(async () => document.querySelector('dialog')!.close())
  box().focus()
  await act(async () => means.show({label: 'There', Component: () => <p>…</p>}))
  expect(label()).toBe('There')
})

it('leaves the focus to whoever writes somewhere else by the time it writes', () => {
  const {means} = placeHere()
  threadBox().focus()
  means.write('late')
  expect(document.activeElement).toBe(threadBox())
  expect([box().value, threadBox().value]).toEqual(['late', ''])
  means.write('r')
  expect([box().value, box().selectionStart], 'after the words before').toEqual(['later', 5])
  box().setSelectionRange(0, 0)
  means.write('a bit ')
  means.write('too ')
  expect([box().value, box().selectionStart]).toEqual(['a bit too later', 10])
  means.compose({id: 'reply', label: 'Replying', message: {roomId: ROOM} as Message})
  expect(document.activeElement, 'nor does a mode take it').toBe(threadBox())
  document.querySelector<HTMLElement>('nav a')!.focus()
  means.write('!')
  expect(document.activeElement, 'but not to a link').toBe(box())
})

it('puts the text box in a mode in the conversation on the screen, whatever its message says', () => {
  const start = vi.fn()
  const {means} = hereAt({
    target: box(), route: readRoute(location.hash), wholeChat: chat, rooms: [],
    viewIn: () => ({chat, composers: {read: () => ({mode: null}), start} as unknown as Composers}),
  })
  const mode = {id: 'reply', label: 'Replying', message: {roomId: NEXT} as Message}
  means.compose(mode)
  expect(start).toHaveBeenCalledWith(ROOM, mode)
})

it('opens nothing late over something else that’s open, or while someone writes', async () => {
  const labels = () => [...document.querySelectorAll('dialog')].map(sheet => sheet.getAttribute('aria-label'))
  await press('l', {ctrlKey: true})
  await press('u', {ctrlKey: true})
  await press('k', {ctrlKey: true})
  await act(async () => ready.resolve())
  expect(labels(), 'another sheet').toEqual(['Sheet'])
  await press('k', {ctrlKey: true})
  ready = Promise.withResolvers()
  await press('l', {ctrlKey: true})
  await render(true)
  await act(async () => ready.resolve())
  expect(labels(), 'a menu').toEqual(['Open'])
  await render()
  ready = Promise.withResolvers()
  box().focus()
  await press('l', {ctrlKey: true})
  await write()
  await act(async () => ready.resolve())
  expect(labels(), 'writing').toEqual([])
  ready = Promise.withResolvers()
  await press('l', {ctrlKey: true})
  for (const key of ['Shift', 'ArrowLeft', 'Escape']) await press(key)
  await write(false)
  await act(async () => ready.resolve())
  expect(labels(), 'keys that write nothing').toEqual(['Later'])
})

it('opens something late also for somebody who moved a slider', async () => {
  const slider = document.body.appendChild(Object.assign(document.createElement('input'), {type: 'range'}))
  slider.focus()
  await press('l', {ctrlKey: true})
  await write()
  await act(async () => ready.resolve())
  expect(label()).toBe('Later')
})

it('puts the text box in no other mode late, while someone writes', async () => {
  const start = vi.fn()
  const here = hereAt({
    target: box(), route: readRoute(location.hash), wholeChat: chat, rooms: [],
    viewIn: () => ({chat, composers: {read: () => ({mode: null}), start} as unknown as Composers}),
  })
  const mode = {id: 'reply', label: 'Replying', message: {roomId: ROOM} as Message}
  const own = createSheets()
  const means = whileHere(here.means, own)
  means.compose(mode)
  expect(start).toHaveBeenCalledOnce()
  await write()
  means.compose(mode)
  expect(start).toHaveBeenCalledOnce()
  expect(own.missed()?.words).toContain('Replying')
})

it('takes no Enter for the text box that comes right after one for a sheet', async () => {
  await press('k', {ctrlKey: true})
  const dialog = document.querySelector('dialog')!
  const enter = (at: number, target: Element, key = 'Enter') => {
    const event = Object.defineProperties(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}), {isTrusted: {value: true}, timeStamp: {value: at}})
    const wasSecond = isSecondEnter(event)
    target.dispatchEvent(event)
    return wasSecond
  }
  await act(async () => void enter(1000, dialog))
  expect(enter(1200, box())).toBe(true)
  await act(async () => void enter(2000, dialog))
  expect(enter(2500, box()), 'a moment later').toBe(false)
  await act(async () => void enter(3000, dialog))
  enter(3050, box(), 'k')
  expect(enter(3100, box()), 'after writing something').toBe(false)
})

it('leads nobody away late from one screen to another, such as where a new recovery key is', async () => {
  location.hash = settingsHref
  await press('b', {ctrlKey: true})
  await goTo(recoveryHref)
  await act(async () => ready.resolve())
  expect(location.hash).toBe(recoveryHref)
})

it('takes no second Enter for a sheet that the first one opened', async () => {
  const pressed = vi.fn()
  const Choice = () => <button autoFocus onClick={pressed}>Send it</button>
  const enter = (at: number) => act(async () => {
    const event = Object.defineProperties(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}), {isTrusted: {value: true}, timeStamp: {value: at}})
    if ((document.querySelector('dialog button') ?? box()).dispatchEvent(event)) document.querySelector<HTMLElement>('dialog button')?.click() // as a browser does
  })
  const now = vi.spyOn(performance, 'now')
  now.mockReturnValue(1000)
  await enter(1000)
  now.mockReturnValue(1100)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Page sheet={false} /><Sheet label="Choice" onClose={() => {}}>{() => <Choice />}</Sheet></AppProvider>))
  await enter(1200)
  expect(pressed).not.toHaveBeenCalled()
  await enter(1700)
  expect(pressed).toHaveBeenCalledOnce()
  await enter(1800)
  expect(pressed, 'a sheet that was there before takes both').toHaveBeenCalledTimes(2)
})

it('opens something late also after the action itself wrote', async () => {
  onTestFinished(() => { delete (document as Partial<Document>).execCommand })
  document.execCommand = (_, __, words) => { // which the browser takes for typing
    box().value = words!
    box().dispatchEvent(Object.defineProperty(new Event('input', {bubbles: true}), 'isTrusted', {value: true}))
    return true
  }
  box().focus()
  const means = whileHere(placeHere().means, createSheets())
  means.write('words')
  expect(box().value).toBe('words')
  means.open(roomHref(NEXT))
  expect(readRoute(location.hash).roomId).toBe(NEXT)
})

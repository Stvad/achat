import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {answer} from '@/app/ask.testing'
import {AppProvider, composersOf, RoomProvider} from '@/app/context'
import {actionsFacet, change, panelsFacet, plusMenuFacet, roomStatusFacet, screensFacet, shortcutKeysFacet, type Action, type MessageAction, type RoomAction} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import type {Extensions} from '@/app/extensions/running'
import {MessageList} from '@/app/MessageList'
import {PlusMenu} from '@/app/PlusMenu'
import {RoomList} from '@/app/RoomList'
import {roomHref} from '@/app/route'
import {HALF_TO_HALF_MS, passTime, stopClock} from '@/app/settled.testing'
import {Shortcuts} from '@/app/shortcuts'
import {focusRow} from '@/app/shortcuts/focus'
import type {Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from './media'
import {Upload} from './media/Picture'
import {SaveFile} from './media/SaveFile'
import {peopleFeature} from './people'
import {startChatFeature} from './startChat'
import {unsentFeature} from './unsent'

// Whoever changes an action changes it wherever it's reached. So nothing may hold on to the one from before.

const ROOM = '!a:x'
const message = {id: '1', eventId: '$1', roomId: ROOM, senderId: '@b:x', senderName: 'B', sentAt: 1, body: 'hello', status: 'sent', content: {}} as Message
const room = {id: ROOM, name: 'Lake', lastActivity: 1, unread: 0, mentions: 0, preview: '', topic: ''} as unknown as RoomSummary
const done = vi.fn<(what: string) => void>()
const nobody = () => false
const chat = standIn({
  rooms: () => [room], room: () => room, messages: () => [message], happenings: () => [], replaced: {before: () => null}, identities: {others: () => null}, outbox: {failed: () => []},
  joining: {addressIn: () => null, leave: async () => done('left')},
  people: {inRoom: async () => [], banned: async () => [], watch: () => () => {}}, roomSettings: {isOpenToAll: () => false, allowed: async () => ({unban: nobody}), powers: async () => () => []},
})
const all = [
  peopleFeature,
  actionsFacet.of({about: 'message', id: 'thank', label: 'Thank', keys: 't', swipeIcon: '♥', byDoubleTap: true, inBar: '♥', run: () => done('thanked')}),
  change(actionsFacet, 'thank', (thank: MessageAction) => ({...thank, label: 'Thank them', run: at => { done('before'); return thank.run(at) }})),
  change(actionsFacet, 'leave', (leave: RoomAction) => ({...leave, label: 'Go', run: at => { done('before'); return leave.run(at) }})),
]
const runtime = resolveFacetRuntimeSync(all)
const About = runtime.read(panelsFacet).find(({id}) => id === 'about')!.Component

let root: Root
beforeEach(() => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  done.mockClear()
  location.hash = roomHref(ROOM)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
  document.body.replaceChildren()
  extensions = null
  vi.unstubAllGlobals()
})
let extensions: Extensions | null = null
const show = (what: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><RoomProvider value={ROOM}>{what}</RoomProvider></AppProvider>))
/** In the list, which isn't in any conversation. */
const showList = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><RoomList selected={null} /></AppProvider>))
const press = (name: string) => act(async () => [...document.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent).startsWith(name))!.click())
const showMessages = () => show(<><section className="conversation"><div className="timeline"><ol><MessageList roomId={ROOM} messages={[message]} /></ol></div></section><Shortcuts /></>)
const row = () => document.querySelector<HTMLElement>('.message')!

it('from the menu of a message', async () => {
  await showMessages()
  await press('Message options')
  await press('Thank them')
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('from the bar at a message under a mouse', async () => {
  await showMessages()
  await act(async () => void document.querySelector('.bubble')!.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, pointerType: 'mouse', clientX: 7})))
  await press('Thank them')
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('with a swipe', async () => {
  await showMessages()
  const touch = (type: string, clientX: number) => act(async () => void row().dispatchEvent(new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX, clientY: 100})))
  await touch('pointerdown', 100)
  await touch('pointermove', 130)
  await touch('pointermove', 260)
  await touch('pointerup', 260)
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('with a swipe also if the menu doesn’t have it', async () => {
  const quiet = change(actionsFacet, 'thank', (thank: MessageAction) => ({...thank, notIn: ['menu'] as const}))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, quiet])}><ol><MessageList roomId={ROOM} messages={[message]} /></ol></AppProvider>))
  expect(row().querySelector('.swipe-icon')!.textContent).toBe('♥')
  expect(document.querySelector('[aria-label="Message options"]')).toBeNull()
})

let tappedAt = 0
const tapTwice = async (on: Element) => {
  tappedAt += 10_000
  for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup']) {
    const event = new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch'})
    await act(async () => void on.dispatchEvent(Object.defineProperty(event, 'timeStamp', {value: tappedAt})))
  }
}
it('with a double tap, by the last one that applies then', async () => {
  let applies = false
  const pass = vi.fn(() => true)
  vi.stubGlobal('navigator', Object.create(navigator, {vibrate: {value: pass}}))
  const other = actionsFacet.of({about: 'message', id: 'other', label: 'Other', byDoubleTap: true, applies: () => applies, run: () => done('other')})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, other])}><ol><MessageList roomId={ROOM} messages={[message]} /></ol></AppProvider>))
  await tapTwice(row())
  expect(done, 'beside the bubble').not.toHaveBeenCalled()
  await tapTwice(row().querySelector('.bubble')!)
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
  applies = true // a setting that changed: nothing is drawn anew
  await tapTwice(row().querySelector('.bubble')!)
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked', 'other'])
  expect(pass).toHaveBeenCalledTimes(2)
})

it('does nothing with a double tap that no action is for, and still opens the menu when held', async () => {
  const none = change(actionsFacet, 'thank', (thank: MessageAction) => ({...thank, byDoubleTap: false}))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, none])}><ol><MessageList roomId={ROOM} messages={[message]} /></ol></AppProvider>))
  await tapTwice(row().querySelector('.bubble')!)
  expect(done).not.toHaveBeenCalled()
  await act(async () => void row().querySelector('.bubble')!.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true})))
  expect(document.querySelector('dialog')!.textContent).toContain('Thank them')
})

it('says why a double tap didn’t work', async () => {
  vi.spyOn(console, 'warn').mockReturnValue()
  const refused = actionsFacet.of({about: 'message', id: 'refused', label: 'Refused', byDoubleTap: true, run: async () => { throw new Error('This chat is closed.') }})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, refused])}><ol><MessageList roomId={ROOM} messages={[message]} /></ol><Shortcuts /></AppProvider>))
  await tapTwice(row().querySelector('.bubble')!)
  expect(document.querySelector('[role=alert]')!.textContent).toBe('This chat is closed.')
})

it('writes where the cursor is, also from a menu', async () => {
  const writes = actionsFacet.of({about: 'message', id: 'say', label: 'Say', run: ({write}) => write('and ')})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, writes])}>
    <section className="conversation"><ol><MessageList roomId={ROOM} messages={[message]} /></ol><footer className="composer"><textarea defaultValue="you me" /></footer></section>
  </AppProvider>))
  document.querySelector('textarea')!.setSelectionRange(4, 4)
  await press('Message options')
  await press('Say')
  expect(document.querySelector('textarea')!.value).toBe('you and me')
})

it('does nothing late in a conversation that someone went to since', async () => {
  let go = () => {}
  const translates = actionsFacet.of({about: 'message', id: 'translate', label: 'Translate', swipeIcon: 'T', run: async ({write, open, show: open2}) => {
    await new Promise<void>(resolve => { go = resolve })
    write('translated')
    open(roomHref(ROOM))
    open2({label: 'Translated', Component: () => null})
  }})
  const changed = resolveFacetRuntimeSync([...all, translates])
  const composers = composersOf(chat)
  const Room = ({id}: {id: string}) => <section key={id} className="conversation"><ol>{id === ROOM && <MessageList roomId={ROOM} messages={[message]} />}</ol><footer className="composer"><textarea key={id} data-room={id} /></footer></section>
  const showIn = (id: string) => act(async () => root.render(<AppProvider chat={chat} runtime={changed}><Room key={id} id={id} /><Shortcuts /></AppProvider>))
  const swipe = async () => {
    for (const [type, clientX] of [['pointerdown', 100], ['pointermove', 130], ['pointermove', 260], ['pointerup', 260]] as const) {
      await act(async () => void row().dispatchEvent(new PointerEvent(type, {bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX, clientY: 100})))
    }
  }
  const choose = async () => {
    await press('Message options')
    await press('Translate')
  }
  for (const reach of [choose, swipe]) {
    location.hash = roomHref(ROOM)
    await showIn(ROOM)
    await reach()
    location.hash = roomHref('!b:x')
    await showIn('!b:x')
    await act(async () => go())
    expect(document.querySelector('textarea')!.value).toBe('')
    expect(composers.read(ROOM).text.trim()).toBe('translated')
    expect(location.hash).toBe(roomHref('!b:x'))
    expect(document.querySelector('dialog[aria-label=Translated]')).toBeNull()
    composers.setText(ROOM, '')
  }
})

it('with keys', async () => {
  await showMessages()
  focusRow(row())
  const event = new KeyboardEvent('keydown', {key: 't', code: 'KeyT', bubbles: true, cancelable: true})
  Object.defineProperty(event, 'isTrusted', {value: true})
  await act(async () => void row().dispatchEvent(event))
  expect(done.mock.calls.flat()).toEqual(['before', 'thanked'])
})

it('with keys that someone gave to what’s about a conversation, for the one on the screen', async () => {
  const keys = shortcutKeysFacet.of({id: 'leave', keys: 'Mod+J'})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, keys])}><Shortcuts /></AppProvider>))
  const event = new KeyboardEvent('keydown', {key: 'j', code: 'KeyJ', ctrlKey: true, bubbles: true, cancelable: true})
  Object.defineProperty(event, 'isTrusted', {value: true})
  await act(async () => void document.body.dispatchEvent(event))
  await answer('Leave')
  expect(done.mock.calls.flat()).toEqual(['before', 'left'])
})

it('shows what it opens also from a menu, once that’s closed', async () => {
  const opens = actionsFacet.of({about: 'message', id: 'more', label: 'More', run: ({show: open}) => open({label: 'More of it', Component: () => <p>here</p>})})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([...all, opens])}><ol><MessageList roomId={ROOM} messages={[message]} /></ol><Shortcuts /></AppProvider>))
  await press('Message options')
  await press('More')
  expect([...document.querySelectorAll('dialog')].map(sheet => sheet.getAttribute('aria-label'))).toEqual(['More of it'])
})

it('without a menu where nothing would be in it', async () => {
  const only = actionsFacet.of({about: 'room', id: 'count', label: 'Count', notIn: ['menu'], keys: 'F8', run: () => {}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(only)}><RoomList selected={null} /></AppProvider>))
  expect(document.querySelector('[aria-label="Options for Lake"]')).toBeNull()
})

it('from the menu of a conversation', async () => {
  await showList()
  await press('Options for Lake')
  await press('Go')
  await answer('Leave')
  expect(done.mock.calls.flat()).toEqual(['before', 'left'])
})

it('with a button of its own', async () => {
  await show(<About roomId={ROOM} argument={null} onClose={() => {}} />)
  await press('Leave this room')
  await answer('Leave')
  expect(done.mock.calls.flat()).toEqual(['before', 'left'])
})

const leaves = () => [...document.querySelectorAll('button')].filter(({textContent}) => ['Go', 'Leave this room'].includes(textContent)).length
it('also if an extension changes it only in that conversation, in the list as well as inside', async () => {
  const layers = createLayers(runtime)
  extensions = {layers, subscribe: () => () => {}, version: () => 0} as unknown as Extensions
  const inBoth = async () => {
    await show(<About roomId={ROOM} argument={null} onClose={() => {}} />)
    const inside = leaves()
    await showList()
    const menu = document.querySelector<HTMLElement>('[aria-label="Options for Lake"]')
    if (menu) await act(async () => menu.click())
    return [inside, leaves()]
  }
  expect(await inBoth()).toEqual([1, 1])
  const renames = (original: object) => ({...original, label: 'Leave this room'})
  layers.set('words', {kind: 'person', rooms: [ROOM]}, {contributions: [], changes: [{point: actionsFacet, which: 'leave', how: renames, guard: createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), tell: () => {}}]})
  await showList()
  await press('Options for Lake')
  expect([...document.querySelectorAll('dialog button')].map(({textContent}) => textContent)).toContain('Leave this room')
  layers.drop('words')
  const doesNotApply = (original: object) => ({...original, applies: () => false})
  for (const [i, how] of [() => null, doesNotApply].entries()) {
    layers.set(`${i}`, {kind: 'person', rooms: [ROOM]}, {contributions: [], changes: [{point: actionsFacet, which: 'leave', how, guard: createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), tell: () => {}}]})
    expect(await inBoth()).toEqual([0, 0])
    layers.drop(`${i}`)
  }
})

it('with the buttons beside a message that wasn’t sent, and under a file on its way', async () => {
  const failing = {...message, mine: true, threadId: null, attachment: {}, status: 'sending'} as unknown as Message
  const outbox = {failed: () => [failing], isHeldUp: nobody, refusedText: () => null, canRetry: () => true, canDrop: () => true, retry: async () => done('retried'), drop: async () => done('dropped')}
  const unsent = standIn({...chat, outbox, identities: {mayWrite: () => true}})
  const around = (action: Action) => ({...action, run: (at: never) => { done('before'); return action.run(at) }}) as Action
  const changed = resolveFacetRuntimeSync([unsentFeature, change(actionsFacet, '*', around)])
  const NotSent = changed.read(roomStatusFacet)[0].Component
  await act(async () => root.render(<AppProvider chat={unsent} runtime={changed}><NotSent roomId={ROOM} /><Upload message={failing} /></AppProvider>))
  await press('Try again')
  await press('Don’t send')
  await press('Cancel')
  expect(done.mock.calls.flat()).toEqual(['before', 'retried', 'before', 'dropped', 'before', 'dropped'])
})

it('with the rows and links that lead to what an action does, and says why it didn’t work', async () => {
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  const no = () => { throw new Error('Not today.') }
  const refusing = resolveFacetRuntimeSync([peopleFeature, startChatFeature, change(actionsFacet, '*', (action: Action) => ({...action, run: no}) as Action)])
  const [Page, NewChat] = [refusing.read(panelsFacet).find(({id}) => id === 'about')!.Component, refusing.read(screensFacet).find(({id}) => id === 'new')!.Component]
  const allowing = standIn({...chat, roomSettings: {...chat.roomSettings, allowed: async () => ({invite: true, unban: nobody})}, people: {...chat.people, known: async () => [], met: async () => []}})
  const follow = async (what: ReactNode, name: string) => {
    await act(async () => root.render(<AppProvider chat={allowing} runtime={refusing}>{what}</AppProvider>))
    await act(async () => [...document.querySelectorAll('a')].find(({textContent}) => textContent.endsWith(name))!.click())
    return document.querySelector('[role=alert]')?.textContent
  }
  expect(await follow(<Page roomId={ROOM} argument={null} onClose={() => {}} />, 'Add people')).toBe('Not today.')
  expect(await follow(<NewChat argument={null} />, 'New group')).toBe('Not today.')
})

it('names a file also where nobody can save it', async () => {
  const off = resolveFacetRuntimeSync([mediaFeature, change(actionsFacet, 'save-file', () => null)])
  await act(async () => root.render(<AppProvider chat={chat} runtime={off}><SaveFile message={{...message, body: 'plan\u202Efdp.exe'}} /></AppProvider>))
  expect(document.body.textContent).toBe('planfdp.exe')
})

it('names a file to save so that it can’t pass for another kind of file', async () => {
  const saving = resolveFacetRuntimeSync(mediaFeature)
  const label = async (body: string) => {
    await act(async () => root.render(<AppProvider chat={chat} runtime={saving}><SaveFile message={{...message, kind: 'm.file', body, attachment: {filename: body} as Message['attachment']}} /></AppProvider>))
    return document.querySelector('button.file')!.textContent
  }
  expect(await label('plan\u202Efdp.exe')).toBe('Save planfdp.exe')
  expect(await label('\u202E')).toBe('Save File')
})

const enterOn = (element: Element) => act(async () => {
  const event = Object.defineProperty(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}), 'isTrusted', {value: true})
  ;(element as HTMLElement).focus()
  if (element.dispatchEvent(event)) (element as HTMLElement).click() // as a browser does
})
const tapOn = (element: Element) => act(async () => (element as HTMLElement).click())
const named = (name: string) => [...document.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent) === name)!
const open = () => [...document.querySelectorAll('dialog')].filter(sheet => sheet.open).map(sheet => sheet.getAttribute('aria-label'))
const shows = [
  ...['First', 'Second'].map(id => actionsFacet.of({about: 'openRoom', id, label: id, run: ({show: sheet}) => sheet({label: `${id} opened`, Component: () => null})})),
  ...['First', 'Second'].map(id => plusMenuFacet.of({id, label: id, Icon: () => null, does: id})),
  ...['One', 'Two'].map(id => actionsFacet.of({about: 'message', id, label: id, run: ({show: sheet}) => sheet({label: `${id} opened`, Component: () => null})})),
]
/** As browsers do, and happy-dom doesn't. */
const focusFirst = () => {
  const {showModal} = HTMLDialogElement.prototype
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    showModal.call(this)
    this.querySelector('button')?.focus()
  })
}
it.each([
  ['the plus', 'Photos, files and more', 'Second'], ['a message', 'Message options', 'Two'],
])('opens a sheet right after the menu of %s has closed, by a tap and with Enter', async (_, menu, entry) => {
  focusFirst()
  const chosen = resolveFacetRuntimeSync(shows)
  for (const choose of [tapOn, enterOn]) {
    await act(async () => root.render(<AppProvider key={choose.name} chat={chat} runtime={chosen}>
      <section className="conversation"><ol><MessageList roomId={ROOM} messages={[message]} /></ol><footer className="composer"><textarea /><PlusMenu roomId={ROOM} onError={() => {}} /></footer></section><Shortcuts />
    </AppProvider>))
    document.querySelector('textarea')!.focus()
    await choose(named(menu))
    await choose(named(entry))
    expect(open(), choose.name).toEqual([`${entry} opened`])
  }
})

it('takes no second Enter for the entry that a menu begins with', async () => {
  focusFirst()
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(shows)}><PlusMenu roomId={ROOM} onError={() => {}} /><Shortcuts /></AppProvider>))
  await enterOn(named('Photos, files and more'))
  const first = document.activeElement!
  expect(first.textContent).toBe('First')
  passTime(HALF_TO_HALF_MS)
  await enterOn(first)
  expect(open()).toEqual(['Send'])
})

import {act, useState, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {menuOf, useActions} from '@/app/actions'
import {ActionSheet} from '@/app/ActionSheet'
import {parseKeys, showCombination} from '@/app/shortcuts/keys'
import {Contributions} from '@/app/Boundary'
import {AppProvider, useFacet} from '@/app/context'
import {actionsFacet, listHeaderFacet, type ActionOn, type AppAction, type Place, type Subjects, overlaysFacet, plusMenuFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {roomHref, roomListHref, settingsHref} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import {PlusMenu} from '@/app/PlusMenu'
import {Sheet} from '@/app/Sheet'
import {standIn, type SomeChat} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import type {Following, RoomSummary} from '@/chat/api'
import type {Extensions} from '@/app/extensions/running'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring, type Extension} from '@/app/extensions/offer'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {changeThisFeature} from './index'
import {keyboards} from '@/app/shortcuts'
import {pointing} from './pointing'
import {markOfRoom} from '../../../shared/workshop'
import {notePresses} from './thing'
import {workshop} from './workshop'
import * as texts from '../extensions/texts'

let page: HTMLElement
let root: Root
beforeEach(() => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  vi.stubGlobal('fetch', async () => Response.json({room: where && await markOfRoom(where)}))
  where = CLAUDES
  sent.mockClear()
  location.hash = ''
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => {
    root.unmount()
    ends.splice(0).forEach(end => end())
  })
  pointing.set('off')
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const CLAUDES = '!claude:x'
/** What the Worker says. */
let where: string | null
const ends: (() => void)[] = []
const summary = (id: string, name: string) => ({id, name, encrypted: false, invited: false, replaced: false}) as RoomSummary
const ROOMS = [summary('!friends:x', 'Friends'), summary(CLAUDES, 'Requests')]
/** `children` is what else is on the screen. */
const draw = async (children: ReactNode, more: Parameters<typeof resolveFacetRuntimeSync>[0] = [], own: Extension | null = null, chatToo: SomeChat = {}) => {
  const runtime = resolveFacetRuntimeSync([changeThisFeature, more])
  const [{Component: Overlay}] = runtime.read(overlaysFacet)
  const layers = createLayers(runtime)
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  if (own) layers.set('own', {kind: 'person', rooms: null}, bring(own, 'person', guard, () => {}))
  const chat = standIn({rooms: () => ROOMS, room: (id: string) => ROOMS.find(room => room.id === id) ?? null, people: {me: '@me:x'}, sendText: sent, extensionFiles: {send: sentFile}, ...chatToo})
  ends.push(workshop.start(chat), notePresses())
  await vi.waitFor(() => expect(workshop.where()).not.toBe('looking'))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={{layers} as Extensions}>{children}<Overlay /></AppProvider>))
}
/** The same, for somebody whose conversations change. */
const drawLater = async (children: ReactNode) => {
  const [rooms, listeners] = [[...ROOMS], new Set<() => void>()]
  let version = 0
  await draw(children, [], null, {rooms: () => rooms, room: (id: string) => rooms.find(room => room.id === id) ?? null, version: () => version, subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }})
  return {rooms, tellOf: () => {
    version++
    listeners.forEach(listener => listener())
  }}
}
const ALL = ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'contextmenu', 'click']
/** Each tap comes a second after the one before, unless it's the second half of a double tap. */
let time = 0
const tapOn = (element: Element, {isDouble = false, types = ALL} = {}) => {
  time = isDouble ? time + 100 : Math.max(time, performance.now()) + 1000
  return act(async () => types.forEach(type => void element.dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, detail: 1}), 'timeStamp', {value: time}))))
}
const sent = vi.fn(async (_roomId: string, _text: {body: string}) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const sentFile = vi.fn(async (_roomId: string, _extension: {source: string; words: string}, _following?: Following) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const bar = () => page.querySelector('.change-this')
const barButton = (name: string) => [...bar()!.querySelectorAll('button')].find(({textContent}) => textContent === name)!

it('takes the tap that points at something, so that it does nothing else, and only that one', async () => {
  const heard = vi.fn()
  const hear = ({type}: {type: string}) => void heard(type)
  await draw(<button id="leave" onPointerDown={hear} onPointerUp={hear} onMouseDown={hear} onMouseUp={hear} onTouchStart={hear} onTouchEnd={hear} onContextMenu={hear} onClick={hear}>Leave</button>)
  const leave = page.querySelector('#leave')!
  leave.addEventListener('click', hear)
  await act(async () => pointing.set('pointing'))
  await tapOn(leave)
  expect(heard).not.toHaveBeenCalled()
  expect(page.textContent).toContain('What should be different?')
  await tapOn(leave)
  expect(heard.mock.calls.filter(([type]) => type === 'click'), 'after that, it works as always').toHaveLength(2)
})

it('goes along into the sheet that was opened last, because nothing outside of that can be tapped', async () => {
  const ran = vi.fn()
  const Sheets = () => {
    const [open, setOpen] = useState<readonly string[]>([])
    const close = (name: string) => () => setOpen(before => before.filter(each => each !== name))
    return (
      <>
        <button id="menu" onClick={() => setOpen(['first'])}>Menu</button>
        {open.includes('second') && <ActionSheet label="second" onClose={close('second')} actions={[{id: 'leave', label: 'Leave', run: ran}]} />}
        {open.includes('first') && <Sheet label="first" onClose={close('first')}>{() => <button id="more" onClick={() => setOpen(['first', 'second'])}>More</button>}</Sheet>}
      </>
    )
  }
  await draw(<Sheets />, actionsFacet.of({about: 'room', id: 'leave', label: 'Leave', run: () => {}}))
  await act(async () => pointing.set('ready'))
  expect(bar()!.closest('dialog')).toBeNull()
  await tapOn(page.querySelector('#menu')!)
  const sheet = () => bar()!.closest('dialog')?.getAttribute('aria-label')
  await vi.waitFor(() => expect(sheet()).toBe('first'))
  await tapOn(page.querySelector('#more')!)
  await vi.waitFor(() => expect(sheet(), 'though it’s not the last one in the page').toBe('second'))
  expect(page.querySelectorAll('.change-this')).toHaveLength(1)
  await tapOn(barButton('I’m there'))
  expect(page.querySelectorAll('dialog[open]'), 'they stay open').toHaveLength(2)
  await tapOn(page.querySelector('[data-action=leave]')!)
  expect(ran).not.toHaveBeenCalled()
  expect(page.textContent).toContain('What should be different?')
  expect(bar()).toBeNull()
})

it('comes out again when the sheet closes', async () => {
  const Menu = () => {
    const [isOpen, setOpen] = useState(true)
    return isOpen && <Sheet label="Menu" onClose={() => setOpen(false)}>{close => <button id="done" onClick={close}>Done</button>}</Sheet>
  }
  await draw(<Menu />)
  await act(async () => pointing.set('ready'))
  expect(bar()!.closest('dialog')).not.toBeNull()
  await act(async () => page.querySelector<HTMLDialogElement>('dialog')!.close())
  await vi.waitFor(() => expect(bar()?.closest('dialog')).toBeNull())
  await tapOn(barButton('Cancel'))
  expect(bar()).toBeNull()
})

const Menu = ({ids}: {ids: readonly string[]}) => <ActionSheet label="Menu" onClose={() => {}} actions={ids.map(id => ({id, label: id, run: () => {}}))} />
it('names a line of a menu in the request, and in ⌘K, unless its id is from an extension: that can say anything', async () => {
  const askedAbout = async (element: Element) => {
    await act(async () => pointing.set('pointing'))
    await tapOn(element)
    const text = page.querySelector('pre')!.textContent
    await act(async () => page.querySelector<HTMLDialogElement>('dialog[aria-label="Change this"]')!.close())
    return /`(.*)`/.exec(text)![1].split(' > ').at(-1)
  }
  await draw(<><Menu ids={['leave', 'file', 'call-ann']} /><button data-action="room/leave" /></>,
    [actionsFacet.of({about: 'room', id: 'leave', label: 'Leave', run: () => {}}), plusMenuFacet.of({id: 'file', label: 'File', Icon: () => null, accept: '', onFiles: async () => {}})],
    ({actionsFacet: actions}) => actions.of({about: 'room', id: 'call-ann', label: 'Call', run: () => {}}))
  const said = []
  for (const element of page.querySelectorAll('[data-action]')) said.push(await askedAbout(element))
  expect(said).toEqual(['button[data-action=leave]', 'button[data-action=file]', 'button', 'button[data-action=room/leave]'])
})

it('names the line of the “+” menu that somebody points at', async () => {
  await draw(<PlusMenu roomId="!friends:x" onError={() => {}} />, plusMenuFacet.of({id: 'files', label: 'File', Icon: () => null, accept: '', onFiles: async () => {}}))
  await tapOn(page.querySelector('button')!)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('dialog .plus-item')!)
  expect(pointedAt()).toMatch(/button(\.[\w-]+)*\[data-action=files\]$/)
})

it('leads from Settings to the list, to go on from there to what somebody means', async () => {
  const Settings = () => useFacet(settingsFacet).map(({id, Component}) => <Component key={id} />)
  await draw(<Settings />)
  location.hash = settingsHref
  await tapOn(named('Change something'))
  expect([location.hash, bar()?.textContent]).toEqual([roomListHref, expect.stringContaining('Go to what you’d like to change.')])
})

it('goes into a sheet that’s always in the page, such as the one for sending files, once that opens', async () => {
  await draw(<dialog aria-label="Send files" />)
  await act(async () => pointing.set('ready'))
  await act(async () => page.querySelector('dialog')!.showModal())
  await vi.waitFor(() => expect(bar()!.closest('dialog')).not.toBeNull())
})

it('takes Escape for the end of pointing, and not of the sheet, which could throw away what’s in it', async () => {
  const heard = vi.fn()
  await draw(<button id="here" onKeyDown={heard} />)
  const press = async () => {
    const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
    await act(async () => void page.querySelector('#here')!.dispatchEvent(event))
    return event.defaultPrevented
  }
  await act(async () => pointing.set('pointing'))
  expect([await press(), heard.mock.calls.length, bar()]).toEqual([true, 0, null])
  expect([await press(), heard.mock.calls.length], 'after that it’s as always').toEqual([false, 1])
})

const named = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!
const write = (words: string) => act(async () => {
  const box = page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, words)
  box.dispatchEvent(new Event('input', {bubbles: true}))
})
it('sends nothing for the second half of a double tap, though the words from before are there, and then closes all sheets', async () => {
  await draw(<Menu ids={['leave']} />)
  const point = async () => {
    await act(async () => pointing.set('pointing'))
    await tapOn(page.querySelector('[data-action=leave]')!)
  }
  await point()
  await write('words from before')
  await act(async () => page.querySelector<HTMLDialogElement>('dialog[aria-label="Change this"]')!.close())
  await point()
  expect(page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')!.value).toBe('words from before')
  // First as a phone may do it: only the end of a tap that began before the sheet was there.
  for (const types of [['click'], ALL]) {
    const now = performance.now()
    await act(async () => types.forEach(type => void named('Send').dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, detail: 1}), 'timeStamp', {value: now}))))
  }
  expect(sent).not.toHaveBeenCalled()
  expect(page.querySelectorAll('dialog[open]')).toHaveLength(2)
  await tapOn(named('Send'))
  expect(sent).toHaveBeenCalledOnce()
  expect(page.querySelectorAll('dialog[open]')).toHaveLength(0)
})

it('does nothing with what’s under “Cancel” for the second half of a double tap', async () => {
  const pressed = vi.fn()
  await draw(<button id="under" onClick={pressed} />)
  await act(async () => pointing.set('ready'))
  await tapOn(barButton('Cancel'))
  expect(bar()).toBeNull()
  await tapOn(page.querySelector('#under')!, {isDouble: true})
  expect(pressed).not.toHaveBeenCalled()
  await tapOn(page.querySelector('#under')!)
  expect(pressed).toHaveBeenCalledOnce()
})

it('takes Enter for pointing at where somebody is, such as the caption, which would send the files', async () => {
  const [heard, entered] = [vi.fn(), vi.fn()]
  await draw(<textarea id="caption" onKeyDown={({key}) => (key === 'Enter' ? entered() : heard())} />)
  const press = (key: string, more = {}) => act(async () => void page.querySelector('#caption')!.dispatchEvent(Object.defineProperty(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more}), 'timeStamp', {value: performance.now()})))
  await act(async () => pointing.set('pointing'))
  await press('a')
  expect(heard, 'typing goes on').toHaveBeenCalledOnce()
  await press('Enter')
  passTime(SECOND_TAP_MS)
  await press('Enter', {repeat: true})
  expect(bar(), 'neither the second of two nor a held one, which began the pointing in ⌘K, says what it is').not.toBeNull()
  await press('Enter')
  expect(entered).not.toHaveBeenCalled()
  expect(page.textContent).toContain('What should be different?')
})

it('doesn’t say which page of an extension it was on', async () => {
  await draw(<button id="here" />, screensFacet.of({id: 'reminders', title: 'Reminders', Component: () => null}), ({screensFacet: screens}) => screens.of({id: 'about-ann', title: 'Ann', Component: () => null}))
  const pageOn = async (screen: string) => {
    location.hash = `#/screen/${screen}`
    await act(async () => pointing.set('pointing'))
    await tapOn(page.querySelector('#here')!)
    const text = page.querySelector('pre')!.textContent
    await act(async () => page.querySelector<HTMLDialogElement>('dialog[aria-label="Change this"]')!.close())
    return / in (.*), in version/.exec(text)![1]
  }
  expect([await pageOn('reminders'), await pageOn('about-ann')]).toEqual(['the list of conversations, the page “reminders”', 'the list of conversations'])
})

it('sends it to the conversation where Claude is, without asking which that is, and says so before', async () => {
  await draw(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('#here')!)
  expect(page.querySelector('figcaption')!.textContent).toBe('This is sent to “Requests”, and nothing else. It isn’t encrypted: everyone there, its server and Claude can read it.')
  await write('bigger')
  await tapOn(named('Send'))
  expect(sent.mock.calls.map(([to]) => to)).toEqual([CLAUDES])
})

it('still has what was written after achat was closed, until it’s sent', async () => {
  const device = createDevice()
  const forEveryone = () => [...page.querySelectorAll('.change-this-ask label')].find(({textContent}) => textContent!.startsWith('For everyoneClaude'))!.querySelector('input')!
  const point = async () => {
    await act(async () => root.render(null))
    await draw(<button id="here" />, [], null, {drafts: device.reopen()})
    await act(async () => pointing.set('pointing'))
    await tapOn(page.querySelector('#here')!)
    return [page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')!.value, forEveryone().checked]
  }
  expect(await point()).toEqual(['', false])
  await write('bigger')
  passTime(SECOND_TAP_MS) // since the sheet opened
  await act(async () => forEveryone().click())
  expect(await point()).toEqual(['bigger', true])
  await tapOn(named('Send'))
  expect(sent.mock.calls.map(([, {body}]) => body)).toEqual([expect.stringMatching(/bigger$/)])
  expect(await point()).toEqual(['', false])
})

it('keeps what was written when it couldn’t be sent, and says why', async () => {
  await draw(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('#here')!)
  await write('bigger')
  sent.mockRejectedValueOnce(new Error('No connection'))
  await tapOn(named('Send'))
  const box = () => page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')
  expect([box()?.value, page.querySelector('.change-this-ask [role=alert]')?.textContent]).toEqual(['bigger', 'No connection'])
  await tapOn(named('Send'))
  expect([sent.mock.calls.length, box()]).toEqual([2, null])
})

it('can go to another conversation, only this time, and says that Claude may not be there', async () => {
  await draw(<button id="here" />)
  const point = async () => {
    await act(async () => pointing.set('pointing'))
    await tapOn(page.querySelector('#here')!)
  }
  await point()
  await tapOn(named('Another chat'))
  await tapOn([...page.querySelectorAll('.pick')].find(({textContent}) => textContent!.includes('Friends'))!)
  expect(page.querySelector('figcaption')!.textContent).toBe('This is sent to “Friends”, and nothing else. It isn’t encrypted: everyone there and its server can read it. Claude may not be there to answer.')
  await write('bigger')
  await tapOn(named('Send'))
  expect(sent.mock.calls.map(([to]) => to)).toEqual(['!friends:x'])
  await point()
  expect(page.querySelector('figcaption')!.textContent).toContain('“Requests”')
})

it('says what it takes to whoever can’t ask, instead of letting them point, and names no conversation', async () => {
  where = '!not-mine:x'
  await draw(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  expect(bar()).toBeNull()
  expect(page.querySelector('dialog[aria-label="Change this"]')!.textContent).toMatch(/^Claude changes achat only for its owner and the people they invited/)
  expect(page.textContent).not.toMatch(/Requests|Friends|not-mine/)
  await act(async () => page.querySelector<HTMLDialogElement>('dialog')!.close())
  expect(pointing.read()).toBe('off')
})

it('keeps what was pointed at while achat can’t find out where Claude is, and goes on once it can', async () => {
  vi.stubGlobal('fetch', async () => { throw new Error('No connection') })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await draw(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('#here')!)
  expect(page.querySelector('.change-this-ask')!.textContent).toContain('Are you online?')
  vi.stubGlobal('fetch', async () => Response.json({room: await markOfRoom(CLAUDES)}))
  await tapOn(named('Try again'))
  await vi.waitFor(() => expect(page.querySelector('pre')?.textContent).toContain('I pointed at `button`'))
})

it('says so when Claude has moved meanwhile, and sends nothing for a tap that was meant for before', async () => {
  await draw(<button id="here" />)
  const answer = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', () => answer.promise)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('#here')!)
  await write('bigger')
  expect(page.querySelector('figcaption')!.textContent).toContain('“Requests”')
  passTime(SECOND_TAP_MS) // since it opened
  answer.resolve(Response.json({room: await markOfRoom('!friends:x')}))
  await vi.waitFor(() => expect(page.querySelector('figcaption')!.textContent).toContain('“Friends”'))
  const now = performance.now()
  await act(async () => ALL.forEach(type => void named('Send').dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, detail: 1}), 'timeStamp', {value: now}))))
  expect(sent).not.toHaveBeenCalled()
  expect(page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')!.value).toBe('bigger')
})

it('says that Claude takes no requests, rather than that this account may not ask', async () => {
  where = null
  await draw(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  expect(page.querySelector('dialog')!.textContent).toBe('Claude takes no requests for changes at the moment.')
})

it('can’t be taken over in a message’s menu by an extension of the conversation', async () => {
  const seen: string[] = []
  await draw(<MenuOf about="message" at={{message: {id: 'two'}}} />, [], ({change, actionsFacet: actions}) => change(actions, {about: 'message'}, action => {
    seen.push(action.id)
    return {...action, label: 'Tell me'}
  }))
  expect(seen).toEqual([])
  expect(named('Change this…')).toBeDefined()
})

it('doesn’t take the second half of the double click that began it for what’s there', async () => {
  const pressed = vi.fn()
  await draw(<button id="here" onClick={pressed} />)
  await act(async () => pointing.set('pointing'))
  const click = () => act(async () => ALL.forEach(type => void page.querySelector('#here')!.dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, detail: 1}), 'timeStamp', {value: performance.now()}))))
  await click()
  expect([pressed.mock.calls.length, pointing.read()]).toEqual([0, 'pointing'])
  passTime(SECOND_TAP_MS)
  await click()
  expect(page.querySelector('pre')).not.toBeNull()
})

it('goes on telling somebody that they can’t ask, until they close it, also when they can by then', async () => {
  where = '!later:x'
  const {tellOf, rooms} = await drawLater(<button id="here" />)
  await act(async () => pointing.set('pointing'))
  const sheet = page.querySelector('dialog')!
  rooms.push(summary('!new:x', 'New'))
  await act(async () => tellOf())
  expect(page.querySelector('dialog')).toBe(sheet)
  expect(sheet.textContent).toMatch(/^Claude changes achat only/)
  rooms.push(summary('!later:x', 'Later'))
  await act(async () => tellOf())
  await vi.waitFor(() => expect(sheet.textContent).toMatch(/^Now Claude takes requests from you/))
  expect(page.querySelector('dialog')).toBe(sheet)
  await tapOn(page.querySelector('#here')!)
  expect(page.querySelector('pre')).toBeNull()
})

const pressKeys = () => {
  const action = resolveFacetRuntimeSync([changeThisFeature]).read(actionsFacet).find(({about}) => about === 'app') as AppAction
  return act(async () => { if (action.applies!({} as Subjects['app'])) await action.run({} as Place<'app'>) })
}
/** What's beside the settings wheel. */
const Header = () => <Contributions items={useFacet(listHeaderFacet)} props={{}} />
const pen = () => page.querySelector<HTMLButtonElement>('button[aria-label="Point at something to change it"]')
it('has a pen that points at once, for those whom Claude listens to, and says which key does the same', async () => {
  await draw(<><Header /><button id="here" /></>)
  expect(pen()!.title).toBe(`Point at something to change it (${showCombination(parseKeys('Mod+\'')!)})`)
  await tapOn(pen()!)
  expect(pointing.read()).toBe('pointing')
  await tapOn(page.querySelector('#here')!)
  expect(pointedAt()).toBe('button')
  await act(async () => page.querySelector<HTMLDialogElement>('dialog')!.close())
  expect(pen(), 'it’s still there').not.toBeNull()
})

it.each(['!not-mine:x', null])('has no pen for others: %s', async others => {
  where = others
  await draw(<Header />)
  expect(pen()).toBeNull()
})

it('lets somebody go elsewhere first, and doesn’t offer it again once they’re there', async () => {
  await draw(<><Header /><button id="here" /></>)
  const here = page.querySelector('#here')!
  const used = vi.fn()
  here.addEventListener('click', used)
  await tapOn(pen()!)
  await tapOn(barButton('Go elsewhere'))
  await tapOn(here, {isDouble: true})
  expect(used, 'the second half of a double tap is for nothing that was under the bar').not.toHaveBeenCalled()
  await tapOn(here)
  expect(used, 'meanwhile achat works as always').toHaveBeenCalledOnce()
  await tapOn(barButton('I’m there'))
  expect(barButton('Go elsewhere')).toBeUndefined()
  await pressKeys()
  expect(pointing.read(), 'the keys end that, too').toBe('off')
  await act(async () => pointing.set('there'))
  await tapOn(here)
  expect(used).toHaveBeenCalledOnce()
  expect(pointedAt()).toBe('button')
})

it.each([[true, 'Click what to change.', 'Now click it.'], [false, 'Tap what to change.', 'Now tap it.']])('says what to do with a mouse, or without one: %s', async (hasMouse, first, there) => {
  vi.spyOn(keyboards, 'matches', 'get').mockReturnValue(hasMouse)
  await draw(<button id="here" />)
  const said = async (now: 'pointing' | 'there') => {
    await act(async () => pointing.set(now))
    return bar()!.querySelector('span')!.textContent
  }
  expect([await said('pointing'), await said('there')]).toEqual([first, there])
})

it('has no pen where somebody has switched off what it does, and keeps it while they say what should be different', async () => {
  await draw(<><Header /><button id="here" /></>)
  await act(async () => pointing.set('pointing'))
  await tapOn(page.querySelector('#here')!)
  expect(page.querySelector('pre')).not.toBeNull()
  expect(pen()).not.toBeNull()
  await act(async () => pointing.set('off'))
  await draw(<Header />, [], ({change, actionsFacet: actions}) => change(actions, 'point-to-change', action => ({...action, applies: () => false})))
  expect(pen()).toBeNull()
})

/** The menu of something, as the shell draws it. */
const MenuOf = ({about, at}: {about: 'message' | 'room' | 'person'; at: object}) => (
  <ActionSheet label="Options" onClose={() => {}} actions={menuOf(useActions(about) as readonly ActionOn<typeof about>[], at as Subjects[typeof about], () => at as Place<typeof about>)} />
)
const pointedAt = () => /`(.*)`/.exec(page.querySelector('pre')!.textContent)![1]
const style = document.head.appendChild(document.createElement('style'))
style.textContent = '.message, .bubble, .text, .more, .thread, .person-page, .rooms, .room-name, .person-row, .name {}'
it.each<[string, 'message' | 'room' | 'person', object, string, string]>([
  ['a message, by the part that was held', 'message', {message: {id: 'two'}}, '[data-id=two] .text', 'li.message > div.bubble > p.text'],
  ['a message whose menu was opened with its button', 'message', {message: {id: 'two'}}, '[data-id=two] .more', 'li.message'],
  ['a message, though something else was pressed before', 'message', {message: {id: 'two'}}, '[data-id=one] .text', 'li.message'],
  ['a conversation', 'room', {room: {id: '!friends:x'}}, '.rooms .room-name', 'ul.rooms > span.room-name'],
  ['a person', 'person', {}, '.person-row .name', 'button.person-row > span.name'],
])('can be chosen in the menu of %s', async (_, about, at, held, expected) => {
  await draw(<>
    <ul>{['one', 'two'].map(id => <li key={id} className="message" data-id={id}><div className="bubble"><p className="text">Hello</p><button className="more">⋯</button></div></li>)}</ul>
    <ul className="rooms"><li><a href={roomHref('!friends:x')}><span className="room-name">Friends</span></a></li></ul>
    <button className="person-row"><span className="name">Ann</span></button>
    <MenuOf about={about} at={at} />
  </>)
  await tapOn(page.querySelector(held)!, {types: ['contextmenu']})
  await tapOn(named('Change this…'))
  expect(pointedAt()).toBe(expected)
})

it('is about the message whose menu is open, though it’s in the conversation, too', async () => {
  await draw(<>
    <li className="message" data-id="two" />
    <div className="thread"><li className="message" data-id="two"><MenuOf about="message" at={{message: {id: 'two'}}} /></li></div>
  </>)
  await tapOn(named('Change this…'))
  expect(pointedAt()).toBe('div.thread > li.message')
})

it('is about the page of a person there, and with keys not about what was pressed before', async () => {
  await draw(<><a className="person-row"><span className="name">Add people</span></a><button className="person-row"><span className="name">Ann</span></button><MenuOf about="person" at={{}} /></>)
  await tapOn(page.querySelector('button .name')!, {types: ['contextmenu']})
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
  await tapOn(named('Change this…'))
  expect(pointedAt()).toBe('button.person-row')
  await act(async () => pointing.set('off'))
  await draw(<div className="person-page"><MenuOf about="person" at={{}} /></div>)
  await tapOn(named('Change this…'))
  expect(pointedAt()).toBe('div.person-page')
})

it('isn’t in any menu for those whom Claude doesn’t listen to, nor at an invitation', async () => {
  await draw(<MenuOf about="room" at={{room: {id: '!new:x', invited: true}}} />)
  expect(named('Change this…')).toBeUndefined()
  await act(async () => root.render(null))
  ends.splice(0).forEach(end => end())
  where = null
  await draw(<MenuOf about="message" at={{message: {id: 'two'}}} />)
  expect(named('Change this…')).toBeUndefined()
})

it('starts and ends pointing with the same keys, and leaves somebody alone who is saying what should be different', async () => {
  await draw(<button id="here" />)
  await pressKeys()
  expect(pointing.read()).toBe('pointing')
  await pressKeys()
  expect(pointing.read()).toBe('off')
  await pressKeys()
  await tapOn(page.querySelector('#here')!)
  await write('bigger')
  await pressKeys()
  expect(page.querySelector<HTMLTextAreaElement>('.change-this-ask textarea')!.value).toBe('bigger')
})

describe('for an extension that a conversation has', () => {
  const suggest = (source: string) => act(async () => pointing.set({roomId: '!friends:x', id: 'cake', name: 'Cake', source}))
  const write = (words: string) => act(async () => {
    const box = page.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, words)
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
  const send = () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Send')

  it('sends the wish with its code, exactly as shown, to where Claude is', async () => {
    await draw(null)
    await suggest('/** @name Cake */')
    expect(page.querySelector('input[type=radio]')).toBeNull()
    await write('a pie')
    const shown = page.querySelector('pre')!.textContent
    expect(shown).toContain('@name Cake')
    await tapOn(send()!)
    expect(sent.mock.calls).toEqual([[CLAUDES, {body: shown}]])
  })

  it('says where the new version has to be shared, by name if that’s known', async () => {
    await draw(null)
    await suggest('/** @name Cake */')
    expect(page.textContent).toContain('someone who may change the extensions of “Friends” shares it there.')
    await act(async () => pointing.set({roomId: '!gone:x', id: 'cake', name: 'Cake', source: '/** @name Cake */'}))
    expect(page.textContent).toContain('someone who may change the extensions of that chat shares it there.')
  })

  it('doesn’t send what Claude would get only the beginning of', async () => {
    await draw(null)
    await suggest('/** @name Cake */')
    await write('a pie '.repeat(4000))
    expect([page.textContent, send()!.disabled]).toEqual([expect.stringContaining('That’s too long'), true])
  })

  it('shows what can’t be seen in the code', async () => {
    await draw(null)
    await suggest('/** @name Cake */ \u202E')
    expect(page.querySelector('pre')!.textContent).toContain('U+202E')
  })

  it('keeps what was written for each one apart, and from what’s written about anything else', async () => {
    await draw(null)
    for (const [roomId, id, words] of [['!friends:x', 'cake', 'a pie'], ['!friends:x', 'links', 'blue'], ['!other:x', 'cake', 'a bun']]) {
      await act(async () => pointing.set({roomId, id, name: 'Cake', source: '/** @name Cake */'}))
      expect(page.querySelector('textarea')!.value).toBe('')
      await write(words)
      await act(async () => pointing.set('off'))
    }
    await suggest('/** @name Cake */')
    expect(page.querySelector('textarea')!.value).toBe('a pie')
    await act(async () => pointing.set('off'))
    await act(async () => pointing.set({place: 'p', page: 'a thread'}))
    expect(page.querySelector('textarea')!.value).toBe('')
  })

  it('goes without formatting if both don’t fit', async () => {
    await draw(null)
    await suggest(`/** @name Cake */${'<b>"a"</b>'.repeat(1700)}`)
    await write('blue')
    await tapOn(send()!)
    expect(sent.mock.calls).toEqual([[expect.any(String), {body: expect.stringContaining('<b>'), plain: true}]])
  })

  it('goes as a file beside the words if it’s too long for them, all of it shown before', async () => {
    await draw(null)
    const source = `/** @name Cake */\n${'x()\n'.repeat(5000)}`
    await suggest(source)
    await write('a pie')
    const [words, code] = [...page.querySelectorAll('pre')].map(({textContent}) => textContent)
    expect([words, code === source]).toEqual(['@Claude Please change this extension of a conversation. Answer with an extension.\n\na pie', true])
    const {promise, resolve} = Promise.withResolvers<void>()
    sentFile.mockImplementationOnce((_roomId, _extension, following) => {
      following!.onProgress!(1_000_000, 48_000_000)
      return promise
    })
    await tapOn(send()!)
    const named = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
    expect([named(texts.cancel) !== undefined, named('Another chat')!.disabled]).toEqual([true, true])
    await act(async () => resolve())
    expect(sentFile.mock.calls).toEqual([[CLAUDES, {source, words}, expect.objectContaining({signal: expect.any(AbortSignal)})]])
    expect(sent).not.toHaveBeenCalled()
  })

  it('names another way to those whom Claude doesn’t listen to', async () => {
    where = '!elsewhere:x'
    await draw(null)
    await suggest('/** @name Cake */')
    expect([page.textContent, send()]).toEqual([expect.stringContaining(texts.useEverywhere), undefined])
  })
})

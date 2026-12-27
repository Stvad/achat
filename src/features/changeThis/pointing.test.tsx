import {act, useState, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {ActionSheet} from '@/app/ActionSheet'
import {AppProvider} from '@/app/context'
import {actionsFacet, overlaysFacet, plusMenuFacet} from '@/app/extensionPoints'
import {Sheet} from '@/app/Sheet'
import type {ChatApi} from '@/chat/api'
import type {Extensions} from '@/app/extensions/running'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring, type Extension} from '@/app/extensions/offer'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {changeThisFeature} from './index'
import {pointing} from './pointing'
import {claudesRoom} from './room'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  pointing.set('off')
  page.remove()
  vi.unstubAllGlobals()
})

const CLAUDES = '!claude:x'
/** `children` is what else is on the screen. */
const draw = async (children: ReactNode, more: Parameters<typeof resolveFacetRuntimeSync>[0] = [], own: Extension | null = null) => {
  const runtime = resolveFacetRuntimeSync([changeThisFeature, more])
  const [{Component: Overlay}] = runtime.read(overlaysFacet)
  const layers = createLayers(runtime)
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  if (own) layers.set('own', {kind: 'person', rooms: null}, bring(own, 'person', guard, () => {}))
  const chat = {subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => [], room: (id: string) => (id === CLAUDES ? {id, name: 'Requests', encrypted: false} : null), people: {me: '@me:x'}, drafts: createDevice().reopen()} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={{layers} as Extensions}>{children}<Overlay /></AppProvider>))
}
const ALL = ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'contextmenu', 'click']
const tapOn = (element: Element) => act(async () => ALL.forEach(type => void element.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true}))))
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
  expect(page.textContent).toContain('Where is Claude?')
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
  expect(page.textContent).toContain('Where is Claude?')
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
  claudesRoom.save('@me:x', CLAUDES)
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

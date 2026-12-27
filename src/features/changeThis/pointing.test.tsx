import {act, useState, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {ActionSheet} from '@/app/ActionSheet'
import {AppProvider} from '@/app/context'
import {actionsFacet, overlaysFacet} from '@/app/extensionPoints'
import {Sheet} from '@/app/Sheet'
import type {ChatApi} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {changeThisFeature} from './index'
import {pointing} from './pointing'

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

/** `children` is what else is on the screen. */
const draw = async (children: ReactNode, more: Parameters<typeof resolveFacetRuntimeSync>[0] = []) => {
  const runtime = resolveFacetRuntimeSync([changeThisFeature, more])
  const [{Component: Overlay}] = runtime.read(overlaysFacet)
  const chat = {subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => [], room: () => null, people: {me: '@me:x'}, drafts: createDevice().reopen()} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{children}<Overlay /></AppProvider>))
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

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {overlaysFacet} from '@/app/extensionPoints'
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
  page.remove()
  vi.unstubAllGlobals()
})

it('takes the tap that points at something, so that it does nothing else, and only that one', async () => {
  const heard = vi.fn()
  const runtime = resolveFacetRuntimeSync(changeThisFeature)
  const [{Component: Overlay}] = runtime.read(overlaysFacet)
  const chat = {subscribe: () => () => {}, version: () => 0, ready: () => true, rooms: () => [], room: () => null, people: {me: '@me:x'}, drafts: createDevice().reopen()} as unknown as ChatApi
  const hear = ({type}: {type: string}) => void heard(type)
  await act(async () => root.render(
    <AppProvider chat={chat} runtime={runtime}>
      <button id="leave" onPointerDown={hear} onPointerUp={hear} onMouseDown={hear} onMouseUp={hear} onTouchStart={hear} onTouchEnd={hear} onContextMenu={hear} onClick={hear}>Leave</button>
      <Overlay />
    </AppProvider>))
  const leave = page.querySelector('#leave')!
  leave.addEventListener('click', hear)
  const tap = () => act(async () => {
    for (const type of ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'contextmenu', 'click']) leave.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true}))
  })
  await act(async () => pointing.set('pointing'))
  await tap()
  expect(heard).not.toHaveBeenCalled()
  expect(page.textContent).toContain('Where is Claude?')
  await tap()
  expect(heard.mock.calls.filter(([type]) => type === 'click'), 'after that, it works as always').toHaveLength(2)
})

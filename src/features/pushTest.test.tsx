import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {pushTestFeature} from './pushTest'
import {turnOn} from './pushTestDevice'

vi.mock('./pushTestDevice', () => ({currentState: () => ({kind: 'off'}), turnOn: vi.fn()}))

const device = createDevice()
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

const open = async () => {
  if (root) await act(async () => root.unmount())
  root = createRoot(page)
  const runtime = resolveFacetRuntimeSync(pushTestFeature)
  const [Setting] = runtime.read(settingsFacet).map(({Component}) => Component)
  await act(async () => root.render(<AppProvider chat={standIn({drafts: device.reopen()})} runtime={runtime}><Setting /></AppProvider>))
}
const field = () => page.querySelector('input')!
const press = () => act(async () => page.querySelector<HTMLButtonElement>('form button')!.click())

it('keeps the device’s name until the test is on', async () => {
  await open()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'Kitchen iPhone')
    field().dispatchEvent(new Event('input', {bubbles: true}))
  })
  await open()
  expect(field().value).toBe('Kitchen iPhone')
  vi.mocked(turnOn).mockRejectedValueOnce(new Error('No connection.'))
  await press()
  expect(page.querySelector('[role=alert]')!.textContent).not.toContain('No connection.')
  expect(page.querySelector('.push-failure .quiet')!.textContent).toContain('No connection.')
  await open()
  expect(field().value).toBe('Kitchen iPhone')
  vi.mocked(turnOn).mockResolvedValueOnce({kind: 'on', label: 'Kitchen iPhone', working: true})
  await press()
  expect(turnOn).toHaveBeenLastCalledWith('Kitchen iPhone')
  expect(device.isEmpty()).toBe(true)
})

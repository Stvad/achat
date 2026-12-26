import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Message, SharedPlace} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {PlaceMessage} from './PlaceMessage'
import {SharePlace} from './SharePlace'

const BRIDGE = {latitude: 37.8199, longitude: -122.4783, accuracy: 12}
let root: Root
let page: HTMLElement
let shared: SharedPlace
let send: ReturnType<typeof vi.fn>
const geolocation = {watchPosition: vi.fn(), clearWatch: vi.fn()}

const render = (element: React.ReactNode) => {
  const chat = {places: {of: () => shared, send}} as unknown as ChatApi
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{element}</AppProvider>))
}
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent) === name)!.click())
/** What the device answers, as often as it does. */
const found = (coords: object) => act(async () => geolocation.watchPosition.mock.lastCall![0]({coords}))
const failed = (code: number) => act(async () => geolocation.watchPosition.mock.lastCall![1]({code}))
const sendButton = () => page.querySelector<HTMLButtonElement>('button.primary')!

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({now: new Date(2026, 5, 1, 12)})
  Object.defineProperty(navigator, 'geolocation', {configurable: true, value: geolocation})
  geolocation.watchPosition.mockReset().mockReturnValue(7)
  geolocation.clearWatch.mockReset()
  send = vi.fn(async () => {})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('opens a place in Google Maps, and only once someone asks', async () => {
  shared = {place: BRIDGE, live: null}
  await render(<PlaceMessage message={{body: 'Location'} as Message} />)
  const link = page.querySelector('a')!
  expect(link.href).toBe('https://www.google.com/maps/search/?api=1&query=37.81990%2C-122.47830')
  expect(link.rel).toContain('noreferrer')
  expect(page.textContent).toContain('within 12 m')
  expect(page.querySelector('img, iframe')).toBeNull()
})

it('says so when it can’t tell where a place is, without a link to a wrong one', async () => {
  shared = {place: null, live: null}
  await render(<PlaceMessage message={{body: 'Location'} as Message} />)
  expect(page.querySelector('a')).toBeNull()
  expect(page.textContent).toContain('can’t tell where this is')
})

it('shows by itself that a live location has ended', async () => {
  const until = Date.now() + 60_000
  const live = () => ({until, updatedAt: Date.now(), ended: Date.now() >= until})
  shared = {place: BRIDGE, live: live()}
  await render(<PlaceMessage message={{body: 'Live location'} as Message} />)
  expect(page.textContent).toContain('Until 12:01')
  const {updatedAt} = shared.live!
  vi.setSystemTime(until)
  shared = {place: BRIDGE, live: {...live(), updatedAt}}
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(page.textContent).toContain('Sharing has ended, last seen 12:00')
})

it('sends the best place it knows, and stops asking the device', async () => {
  await render(<SharePlace roomId="!r:x" />)
  expect(geolocation.watchPosition).not.toHaveBeenCalled()
  await press('Send your location')
  expect(sendButton().disabled).toBe(true)
  await found({...BRIDGE, accuracy: 2300, altitude: 5})
  expect(page.textContent).toContain('within 2.3 km')
  await found(BRIDGE)
  await failed(3)
  expect(page.textContent).toContain('within 12 m')
  await press('Send location')
  expect(send).toHaveBeenCalledExactlyOnceWith('!r:x', BRIDGE, undefined)
  expect(page.querySelector('dialog')).toBeNull()
  expect(geolocation.clearWatch).toHaveBeenCalledWith(7)
})

it('says why there is no place, and forgets one it may no longer use', async () => {
  await render(<SharePlace roomId="!r:x" />)
  await press('Send your location')
  await failed(3)
  expect(page.textContent).toContain('Check that location is turned on')
  await found(BRIDGE)
  await failed(1)
  expect(page.textContent).toContain('isn’t allowed to see where you are')
  expect(sendButton().disabled).toBe(true)
})

it('stays open when sending fails', async () => {
  send.mockRejectedValue(new Error('The engine stopped.'))
  await render(<SharePlace roomId="!r:x" />)
  await press('Send your location')
  await found(BRIDGE)
  await press('Send location')
  expect(page.querySelector('[role=alert]')?.textContent).toBe('The engine stopped.')
  expect(sendButton().disabled).toBe(false)
})

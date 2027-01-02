import {act, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi, type Mock} from 'vitest'
import {AppProvider, useComposers, useDraft} from '@/app/context'
import {messageRenderersFacet} from '@/app/extensionPoints'
import type {ChatApi, Message, SharedPlace} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {placesFeature} from '.'
import {PlaceMessage} from './PlaceMessage'
import {Sheet} from '@/app/Sheet'
import {SharePlace} from './SharePlace'

const BRIDGE = {latitude: 37.8199, longitude: -122.4783, accuracy: 12}
let root: Root
let page: HTMLElement
let shared: SharedPlace
let encrypted: boolean
let send: Mock<ChatApi['places']['send']>
let fixes = 0
const geolocation = {watchPosition: vi.fn(), clearWatch: vi.fn()}

const render = (element: React.ReactNode) => {
  const chat = standIn({places: {of: () => shared, send}, room: () => ({encrypted})})
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{element}</AppProvider>))
}
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent) === name)!.click())
/** What the device answers, as often as it does. */
const found = (coords: object, timestamp = ++fixes) => act(async () => geolocation.watchPosition.mock.lastCall![0]({coords, timestamp}))
const failed = (code: number) => act(async () => geolocation.watchPosition.mock.lastCall![1]({code}))
const turn = (state: 'visible' | 'hidden') => act(async () => {
  Object.defineProperty(document, 'visibilityState', {configurable: true, value: state})
  document.dispatchEvent(new Event('visibilitychange'))
})
const wait = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
const sendButton = () => page.querySelector<HTMLButtonElement>('button.primary')!

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({now: new Date(2026, 5, 1, 12)})
  Object.defineProperty(navigator, 'geolocation', {configurable: true, value: geolocation})
  geolocation.watchPosition.mockReset().mockReturnValue(7)
  geolocation.clearWatch.mockReset()
  send = vi.fn(async () => {})
  encrypted = true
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

it('keeps the sender’s words apart from its own', async () => {
  shared = {place: BRIDGE, live: null}
  await render(<PlaceMessage message={{body: 'Live location. Until 11 PM'} as Message} />)
  expect(page.querySelector('b')!.textContent).toBe('Location')
  expect(page.textContent).toContain('“Live location. Until 11 PM”')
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

const Sharing = () => {
  const [open, setOpen] = useState(false)
  return <><button onClick={() => setOpen(true)}>Open</button>{open && <Sheet label="Send your location" onClose={() => setOpen(false)}>{close => <SharePlace roomId="!r:x" threadId={null} close={close} />}</Sheet>}</>
}

it('sends the best place it knows, and stops asking the device', async () => {
  await render(<Sharing />)
  expect(geolocation.watchPosition).not.toHaveBeenCalled()
  await press('Open')
  expect(sendButton().disabled).toBe(true)
  await found({...BRIDGE, accuracy: 2300, altitude: 5})
  expect(page.textContent).toContain('within 2.3 km')
  await found(BRIDGE)
  await failed(3)
  expect(page.textContent).toContain('within 12 m')
  await press('Send location')
  expect(send).toHaveBeenCalledExactlyOnceWith('!r:x', {place: BRIDGE, replyTo: undefined})
  expect(page.querySelector('dialog')).toBeNull()
  expect(geolocation.clearWatch).toHaveBeenCalledWith(7)
})

it('says why there is no place, and forgets one it may no longer use', async () => {
  await render(<Sharing />)
  await press('Open')
  await failed(3)
  expect(page.textContent).toContain('Check that location is turned on')
  await found(BRIDGE)
  await failed(1)
  expect(page.textContent).toContain('isn’t allowed to see where you are')
  expect(sendButton().disabled).toBe(true)
})

it('forgets where you were while it couldn’t look, and looks again', async () => {
  await render(<Sharing />)
  await press('Open')
  await found(BRIDGE)
  await turn('hidden')
  expect(geolocation.clearWatch).toHaveBeenCalledOnce()
  await turn('visible')
  expect(sendButton().disabled).toBe(true)
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(2)
  await found(BRIDGE)
  expect(sendButton().disabled).toBe(false)
})

it('forgets a place when the device goes silent, and takes the next one', async () => {
  await render(<Sharing />)
  await press('Open')
  await found(BRIDGE)
  await failed(3)
  await wait(31)
  expect(sendButton().disabled).toBe(true)
  expect(page.textContent).toContain('Check that location is turned on')
  await found(BRIDGE)
  expect(sendButton().disabled).toBe(false)
  await wait(31)
  expect(page.textContent).toContain('Finding where you are…')
  await failed(3)
  expect(page.textContent).toContain('Check that location is turned on')
})

it('isn’t fooled by a device that answers with the old place again', async () => {
  geolocation.watchPosition.mockImplementation(tell => { setTimeout(tell, 1000, {coords: BRIDGE, timestamp: 1}); return 7 })
  await render(<Sharing />)
  await press('Open')
  await wait(1)
  expect(sendButton().disabled).toBe(false)
  await wait(31)
  expect(sendButton().disabled).toBe(true)
})

it('keeps the place of someone who stands still, by asking again when the device is silent', async () => {
  geolocation.watchPosition.mockImplementation(tell => { setTimeout(tell, 1000, {coords: BRIDGE, timestamp: ++fixes}); return 7 })
  await render(<Sharing />)
  await press('Open')
  await wait(1)
  for (let second = 0; second < 90; second++) {
    await wait(1)
    expect(sendButton().disabled).toBe(false)
  }
  const asked = geolocation.watchPosition.mock.calls.length
  expect(geolocation.clearWatch).toHaveBeenCalledTimes(asked - 1)
  await press('Cancel')
  await wait(90)
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(asked)
  expect(geolocation.clearWatch).toHaveBeenCalledTimes(asked)
})

it('goes on saying that it isn’t allowed to look', async () => {
  await render(<Sharing />)
  await press('Open')
  await found(BRIDGE)
  await failed(1)
  await wait(60)
  expect(page.textContent).toContain('isn’t allowed to see where you are')
  expect(geolocation.watchPosition).toHaveBeenCalledOnce()
})

it('answers a message with a place, and is done answering then', async () => {
  const question = {id: 'q', roomId: '!r:x'} as Message
  const Answering = () => {
    const composers = useComposers()
    const {mode} = useDraft('!r:x')
    return <><button onClick={() => composers.start('!r:x', {id: 'reply', message: question, label: 'Replying', replyTo: question})}>Reply</button><output>{mode?.label}</output><Sharing /></>
  }
  await render(<Answering />)
  await press('Reply')
  expect(page.querySelector('output')!.textContent).toBe('Replying')
  await press('Open')
  await found(BRIDGE)
  await press('Send location')
  expect(send).toHaveBeenCalledWith('!r:x', {place: BRIDGE, replyTo: question})
  expect(page.querySelector('output')!.textContent).toBe('')
})

it('can’t be sent twice, or called off, while it’s being sent', async () => {
  send.mockReturnValue(new Promise(() => {}))
  await render(<Sharing />)
  await press('Open')
  await found(BRIDGE)
  await press('Send location')
  expect([...page.querySelectorAll('.share-place button')].every(button => (button as HTMLButtonElement).disabled)).toBe(true)
})

it('says when the servers can read it too', async () => {
  const warning = 'isn’t encrypted, so its servers can read'
  await render(<Sharing />)
  await press('Open')
  expect(page.textContent).not.toContain(warning)
  encrypted = false
  await act(async () => root.render(null))
  await render(<Sharing />)
  await press('Open')
  expect(page.textContent).toContain(warning)
})

it('stays open when sending fails', async () => {
  send.mockRejectedValue(new Error('The engine stopped.'))
  await render(<Sharing />)
  await press('Open')
  await found(BRIDGE)
  await press('Send location')
  expect(page.querySelector('[role=alert]')?.textContent).toBe('The engine stopped.')
  expect(sendButton().disabled).toBe(false)
})

it.each(['m.location', 'live-location'])('is what shows a message of the kind %s', kind => {
  const {Component} = resolveFacetRuntimeSync(placesFeature).read(messageRenderersFacet).find(({matches}) => matches({kind} as Message))!
  expect(Component).toBe(PlaceMessage)
})

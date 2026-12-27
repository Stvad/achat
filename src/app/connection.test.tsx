import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import {useTrouble, WAIT_MS} from './connection'

let root: Root
let say: (event: object) => void
let report: (state: string) => void
let hears: Set<unknown>
const hear = (listener: unknown) => {
  hears.add(listener)
  return () => hears.delete(listener)
}
const engine = {
  onEvent: (listener: typeof say) => hear(say = listener),
  onSyncState: (listener: typeof report) => hear(report = listener),
} as unknown as Engine
const Sign = () => ({offline: 'gone', failing: 'failing', none: 'fine'})[useTrouble(engine) ?? 'none']
const shows = () => document.body.textContent
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const sync = (state: string) => act(async () => say({type: 'sync_status', state}))
const brake = (state: string) => act(async () => report(state))
const browser = (online: boolean) => act(async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  dispatchEvent(new Event(online ? 'online' : 'offline'))
})
const look = (state: DocumentVisibilityState) => act(async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  hears = new Set()
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<Sign />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  expect(hears.size).toBe(0)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([
  ['the browser', () => browser(false), () => browser(true)],
  ['the engine, which can’t reach the server', () => sync('offline'), () => sync('live')],
])('says that there’s no connection after a while without, by the word of %s, and stops at once', async (_, lose, find) => {
  await lose()
  await pass(WAIT_MS - 1)
  expect(shows()).toBe('fine')
  await pass(1)
  expect(shows()).toBe('gone')
  await find()
  expect(shows()).toBe('fine')
})

it('says that syncing fails only after a while too, and stops at once', async () => {
  await brake('failing')
  await pass(WAIT_MS - 1)
  expect(shows()).toBe('fine')
  await pass(1)
  expect(shows()).toBe('failing')
  await brake('stuck')
  expect(shows()).toBe('failing')
  await brake('fine')
  expect(shows()).toBe('fine')
})

it('says that there’s no connection rather than what comes of it, and not the other for a moment once it’s back', async () => {
  await brake('failing')
  await pass(WAIT_MS)
  await browser(false)
  await pass(WAIT_MS)
  expect(shows()).toBe('gone')
  await browser(true)
  expect(shows()).toBe('fine')
  await pass(WAIT_MS)
  expect(shows(), 'it still fails').toBe('failing')
})

it('doesn’t call it no connection when syncing fails although the browser has one: the engine says so for a server that refuses, too', async () => {
  await sync('offline')
  await brake('failing')
  await pass(WAIT_MS)
  expect(shows()).toBe('failing')
})

it('says nothing about the short gaps that phones have all the time', async () => {
  for (let i = 0; i < 4; i++) {
    await browser(false)
    await pass(WAIT_MS - 1)
    await browser(true)
    await pass(100)
    expect(shows()).toBe('fine')
  }
})

it('goes by whichever still says so, and trying isn’t a connection', async () => {
  await browser(false)
  await sync('offline')
  await pass(WAIT_MS)
  await browser(true)
  await sync('syncing')
  expect(shows()).toBe('gone')
  await sync('live')
  expect(shows()).toBe('fine')
})

it.each(['syncing', 'error'])('doesn’t take a slow start, or a server that answers with errors, for no connection: %s', async state => {
  await sync(state)
  await pass(WAIT_MS * 10)
  expect(shows()).toBe('fine')
})

it('counts anew when somebody comes back to achat, because what it knows may be hours old', async () => {
  await sync('offline')
  await pass(WAIT_MS)
  await look('hidden')
  await pass(60 * 60_000)
  await look('visible')
  expect(shows()).toBe('fine')
  await pass(WAIT_MS - 1)
  expect(shows()).toBe('fine')
  await pass(1)
  expect(shows()).toBe('gone')
})

import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import {useNoConnection, WAIT_MS} from './connection'

let root: Root
let say: (event: object) => void
let hears: Set<unknown>
const engine = {onEvent: (listener: typeof say) => {
  say = listener
  hears.add(listener)
  return () => hears.delete(listener)
}} as unknown as Engine
const Sign = () => (useNoConnection(engine) ? 'gone' : 'fine')
const shows = () => document.body.textContent
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const sync = (state: string) => act(async () => say({type: 'sync_status', state}))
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
  ['the engine, which gets errors from it', () => sync('error'), () => sync('live')],
])('says that there’s no connection after a while without, by the word of %s, and stops at once', async (_, lose, find) => {
  await lose()
  await pass(WAIT_MS - 1)
  expect(shows()).toBe('fine')
  await pass(1)
  expect(shows()).toBe('gone')
  await find()
  expect(shows()).toBe('fine')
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

it('doesn’t take a slow start for no connection', async () => {
  await sync('syncing')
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

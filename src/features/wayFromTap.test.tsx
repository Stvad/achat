import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {AppProvider} from '@/app/context'
import {noticesFacet} from '@/app/extensionPoints'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {askAboutTapFeature} from './askAboutTap'
import {ask, askedAbout, followWaysFromTaps, goneSince, isSurelyTap, type Front, type Shown} from './wayFromTap'

const kept = new Map<string, unknown>()
let there: {tag: string; data: object | null}[]
let visibility: DocumentVisibilityState
let end = () => {}
const shown = (roomId: string, at: number, over: Partial<Shown> = {}): Shown => ({at, tag: `${roomId} room`, roomId, arrived: `$${at}`, ...over})
/** The system shows it, and the service worker notes that. */
const show = (one: Shown) => {
  kept.set('/shown', [...kept.get('/shown') as Shown[] ?? [], one])
  there.push({tag: one.tag, data: {arrived: one.arrived}})
}
const goneFrom = (one: Shown) => { there = there.filter(({tag, data}) => tag !== one.tag || (data as {arrived?: string}).arrived !== one.arrived) }
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const come = async () => {
  visibility = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await pass(1000)
}
const leave = async () => {
  visibility = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  await pass(60_000)
}
const fronts = () => kept.get('/fronts') as Front[] | undefined
beforeEach(() => {
  vi.useFakeTimers({now: 1_000_000})
  kept.clear()
  there = []
  visibility = 'visible'
  location.hash = '#/room/!home:x'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  vi.stubGlobal('navigator', {userAgent: 'iPad', serviceWorker: {getRegistration: async () => ({getNotifications: async () => there})}})
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async (path: string) => kept.has(path) ? Response.json(kept.get(path)) : undefined, put: async (path: string, value: Response) => void kept.set(path, await value.json())})})
})
afterEach(() => {
  end()
  ask(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const start = async () => {
  end = followWaysFromTaps()
  await pass(1000)
}

it('goes to the chat of a notification that has gone right after it came', async () => {
  await start()
  await leave()
  const one = shown('!lake:x', Date.now(), {threadId: '$t'})
  show(one)
  await pass(3000)
  goneFrom(one)
  await come()
  expect(decodeURIComponent(location.hash)).toBe('#/room/!lake:x/thread/$t')
  expect([askedAbout(), fronts()]).toEqual([null, [{at: expect.any(Number) as number, agent: 'iPad', moved: false, there: 0, gone: 1, ago: 3000, did: 'went'}]])
})

it('only asks about one that was there for longer, or when those of several chats have gone', async () => {
  await start()
  await leave()
  const old = shown('!lake:x', Date.now())
  show(old)
  await pass(60_000)
  goneFrom(old)
  await come()
  expect([location.hash, askedAbout()]).toEqual(['#/room/!home:x', old])
  await leave()
  const both = [shown('!lake:x', Date.now()), shown('!work:x', Date.now() + 1)]
  both.forEach(show)
  await pass(1000)
  both.forEach(goneFrom)
  await come()
  expect([location.hash, askedAbout(), fronts()?.at(-1)]).toEqual(['#/room/!home:x', both[1], expect.objectContaining({gone: 2, did: 'asked'})])
})

it('leaves it alone if the system has led there, or none has gone, and says so in Settings', async () => {
  await start()
  expect(fronts()).toBeUndefined()
  await leave()
  const [one, other] = [shown('!lake:x', Date.now()), shown('!work:x', Date.now())]
  ;[one, other].forEach(show)
  await pass(2000)
  goneFrom(one)
  visibility = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await pass(200)
  location.hash = '#/room/!lake:x' // the system can be a little late
  await pass(1000)
  expect([location.hash, askedAbout(), fronts()?.at(-1)]).toEqual(['#/room/!lake:x', null, expect.objectContaining({moved: true, there: 1, gone: 1, did: 'was there'})])
  await leave()
  await come()
  expect([askedAbout(), fronts()?.at(-1)]).toEqual([null, expect.objectContaining({moved: false, there: 1, gone: 0, did: 'nothing'})])
})

it('knows after a start what was there before, and asks about nothing twice', async () => {
  await start()
  await leave()
  const one = shown('!lake:x', Date.now())
  show(one)
  await come()
  end()
  goneFrom(one)
  await pass(60_000)
  await start()
  expect(askedAbout()).toEqual(one)
  expect(fronts()?.at(-1)).not.toHaveProperty('moved')
  dispatchEvent(new Event('focus')) // comes along with it
  await pass(1000)
  expect(askedAbout(), 'still').toEqual(one)
  ask(null)
  await leave()
  await come()
  expect(askedAbout()).toBeNull()
})

it('waits for the next time if achat goes away again at once', async () => {
  await start()
  await leave()
  const one = shown('!lake:x', Date.now())
  show(one)
  goneFrom(one)
  visibility = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await pass(100)
  await leave()
  expect([askedAbout(), fronts(), location.hash]).toEqual([null, undefined, '#/room/!home:x'])
  await come()
  expect([askedAbout(), fronts()?.length]).toEqual([one, 1])
})

it('tells what has gone from what never was there, and a sure tap from a clock that was put back', () => {
  const [a, b] = [shown('!a:x', 100), shown('!b:x', 200)]
  expect(goneSince([a, b], new Set(), {at: 150, there: []})).toEqual([b])
  expect(goneSince([a, b], new Set(), {at: 150, there: [JSON.stringify([a.tag, a.arrived])]})).toEqual([a, b])
  expect([isSurelyTap([], 100), isSurelyTap([a], 90), isSurelyTap([a], 9000), isSurelyTap([a], 10_100), isSurelyTap([a, b], 300)]).toEqual([false, false, true, false, false])
})

it('asks in a line that names the chat, for as long as there’s something to read', async () => {
  vi.useRealTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const runtime = resolveFacetRuntimeSync(askAboutTapFeature)
  const [{Component}] = runtime.read(noticesFacet)
  const lake = {id: '!lake:x', name: 'Lake', unread: 1}
  const chat = standIn({rooms: () => [lake]})
  const page = document.createElement('div')
  let root!: Root
  await act(async () => { (root = createRoot(page)).render(<AppProvider chat={chat} runtime={runtime}><Component /></AppProvider>) })
  expect(page.textContent).toBe('')
  const one = shown('!lake:x', 1)
  await act(async () => ask(one))
  expect(page.textContent).toBe('Did you tap a notification from Lake?NoOpen chat')
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  await press('No')
  expect(page.textContent).toBe('')
  const go = (hash: string) => act(async () => {
    location.hash = hash
    await new Promise(resolve => setTimeout(resolve))
  })
  await act(async () => ask(one))
  await go('#/room/!lake:x')
  expect(page.textContent, 'somebody went there by hand').toBe('')
  await go('#/')
  await press('Open chat')
  expect([page.textContent, decodeURIComponent(location.hash)]).toEqual(['', '#/room/!lake:x/arrived/$1'])
  location.hash = '#/'
  lake.unread = 0
  await act(async () => ask(one))
  expect(page.textContent, 'it was read elsewhere').toBe('')
  await act(async () => root.unmount())
})

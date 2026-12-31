// When the app takes down what was read in threads (`followRooms` in messageNotifications.tsx), as it gets to know of that.
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {backgroundFacet} from '@/app/extensionPoints'
import {createLayers} from '@/app/extensions/layers'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageNotificationsFeature} from './messageNotifications'

const TAG = '!lake:x $boat'
let shown: {tag: string; data: object; close(): void}[]
let areRead: ReturnType<typeof vi.fn<ChatApi['threads']['areRead']>>
let news: ReturnType<ChatApi['threads']['news']>
let isLive: boolean
let end = () => {}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
beforeEach(() => {
  vi.useFakeTimers({now: 1_000_000})
  localStorage.setItem('achat.notifications', '{"wanted":true}')
  const one = {tag: TAG, data: {roomId: '!lake:x', threadId: '$boat', arrived: '$2', ids: ['$1', '$2']}, close: () => { shown = [] }}
  ;[shown, news, isLive] = [[one], [], true]
  areRead = vi.fn(async () => false)
  // No service worker answers, so the page closes them itself.
  const registration = {getNotifications: async () => shown, pushManager: {getSubscription: async () => null}}
  vi.stubGlobal('navigator', {userAgent: '', platform: '', maxTouchPoints: 0, onLine: true, serviceWorker: {getRegistration: async () => registration, ready: Promise.resolve(registration)}})
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {permission: 'granted', prototype: {}})
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => undefined, delete: async () => {}, keys: async () => [], put: async () => {}})})
})
afterEach(() => {
  end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const start = async () => {
  const layers = createLayers(resolveFacetRuntimeSync(messageNotificationsFeature))
  const listeners = new Set<() => void>()
  let rooms = [{id: '!lake:x', name: 'Lake', direct: false, unread: 0, unreadInRoom: 0, unreadReactions: [], lastEventId: null, personId: null, picture: null} as unknown as RoomSummary]
  const chat = standIn({rooms: () => rooms, ready: () => true, live: () => isLive, subscribe: listener => (listeners.add(listener), () => listeners.delete(listener)), threads: {settled: () => true, news: () => news, areRead}, people: {me: '@me:x'}, reactionNotifications: {isSettled: () => true}})
  const work = layers.read(backgroundFacet).find(({id}) => id === 'notifications-follow-rooms')!
  end = work.start(chat, {read: layers.read, broughtBy: layers.broughtBy, waiting: () => [], subscribe: layers.subscribe})
  await pass(0)
  return {change: async () => {
    rooms = [...rooms]
    listeners.forEach(listener => listener())
    await pass(0)
  }}
}
const see = (state: 'visible' | 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
  return pass(0)
}

it('leaves one about which nothing is known, and takes it down once it was read, although no room changes', async () => {
  await start()
  await pass(9000)
  expect(areRead.mock.calls).toEqual([['!lake:x', ['$1', '$2']]])
  expect(shown).toHaveLength(1)
  areRead.mockResolvedValue(true)
  await pass(1000)
  expect(shown).toEqual([])
  await pass(60 * 60_000)
  expect(areRead, 'nobody is asked about what’s gone').toHaveBeenCalledTimes(2)
})

it('asks less and less often, and anew with each change', async () => {
  const {change} = await start()
  await pass(60 * 60_000)
  const inAnHour = areRead.mock.calls.length
  expect(inAnHour).toBeGreaterThan(10)
  expect(inAnHour).toBeLessThan(20)
  areRead.mockClear()
  await change()
  await pass(10_000)
  expect(areRead).toHaveBeenCalledTimes(2)
})

it('asks nobody while the thread has something new', async () => {
  news = [{threadId: '$boat', eventId: '$2', at: 1, notifying: 2}]
  await start()
  await pass(60_000)
  expect(areRead).not.toHaveBeenCalled()
  expect(shown).toHaveLength(1)
})

it('looks again only while somebody looks at achat, and at once when they come back', async () => {
  await start()
  await see('hidden')
  areRead.mockClear()
  await pass(60 * 60_000)
  expect(areRead).not.toHaveBeenCalled()
  areRead.mockResolvedValue(true)
  await see('visible')
  expect(shown).toEqual([])
})

it.each(['while it waits', 'while it asks'])('not once achat has ended %s', async when => {
  let answer = () => {}
  if (when === 'while it asks') areRead.mockReturnValue(new Promise(resolve => { answer = () => resolve(false) }))
  await start()
  end()
  answer()
  await pass(0)
  areRead.mockClear()
  await pass(60_000)
  expect(areRead).not.toHaveBeenCalled()
})

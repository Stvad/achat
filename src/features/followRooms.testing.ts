import {vi} from 'vitest'
import {backgroundFacet} from '@/app/extensionPoints'
import {createLayers} from '@/app/extensions/layers'
import type {RoomSummary} from '@/chat/api'
import {standIn, type SomeChat} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageNotificationsFeature} from './messageNotifications'

export const LAKE = {id: '!lake:x', name: 'Lake', direct: false, unread: 0, unreadInRoom: 0, unreadReactions: [], lastEventId: null, personId: null, picture: null} as unknown as RoomSummary
export const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

let end = () => {}
/** A browser with notifications on, `there` on its screen, and time that passes only when told. `kept` is its storage, as far as it isn't empty. Call before each test. */
export const pretendBrowser = ({there = () => [], kept = {}}: {there?: () => readonly object[]; kept?: object} = {}) => {
  vi.useFakeTimers({now: 1_000_000})
  dispatchEvent(new Event('wheel')) // somebody is there, by this clock
  localStorage.setItem('achat.notifications', '{"wanted":true}')
  // No service worker answers, so the page closes notifications itself.
  const registration = {getNotifications: async () => there(), pushManager: {getSubscription: async () => null}}
  vi.stubGlobal('navigator', {userAgent: '', platform: '', maxTouchPoints: 0, onLine: true, serviceWorker: Object.assign(new EventTarget(), {getRegistration: async () => registration, ready: Promise.resolve(registration)})})
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {permission: 'granted', prototype: {}})
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => undefined, delete: async () => {}, keys: async () => [], put: async () => {}, ...kept})})
  return () => {
    end()
    localStorage.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}

/** The part of achat that follows the rooms for notifications (`followRooms` in messageNotifications.tsx), with one room. */
export const startFollowing = async ({threads, ...parts}: SomeChat = {}) => {
  const layers = createLayers(resolveFacetRuntimeSync(messageNotificationsFeature))
  const listeners = new Set<() => void>()
  let rooms = [LAKE]
  const chat = standIn({
    rooms: () => rooms, ready: () => true, live: () => true, subscribe: listener => (listeners.add(listener), () => listeners.delete(listener)),
    threads: {settled: () => true, news: () => [], ...threads}, people: {me: '@me:x'}, reactionNotifications: {isSettled: () => true}, ...parts,
  })
  const work = layers.read(backgroundFacet).find(({id}) => id === 'notifications-follow-rooms')!
  end() // or the one before would go on, also in the next tests
  end = work.start(chat, {read: layers.read, broughtBy: layers.broughtBy, waiting: () => [], subscribe: layers.subscribe})
  await pass(0)
  return {
    layers, end: () => end(),
    /** The chat says that something changed. The rooms are the same, unless `inRooms`. */
    change: async ({inRooms = false} = {}) => {
      if (inRooms) rooms = [...rooms]
      listeners.forEach(listener => listener())
      await pass(0)
    },
  }
}

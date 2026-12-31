// What the app leaves for the service worker about rooms (`followRooms` in messageNotifications.tsx), when the storage fails or takes long.
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {backgroundFacet} from '@/app/extensionPoints'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring} from '@/app/extensions/offer'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageNotificationsFeature} from './messageNotifications'
import {declineMessagePush, showInNotifications} from './messagePush'
import {forgetReminderPushes, syncReminderPushes} from './reminderPush'

const LAKE = {id: '!lake:x', name: 'Lake', direct: false, unread: 0, unreadInRoom: 0, unreadReactions: [], lastEventId: null, personId: null, picture: null} as unknown as RoomSummary
/** How the next tries at the storage go: each waits for one of these. */
let tries: (() => Promise<void>)[]
/** What was written about rooms, one after the other. */
let written: Record<string, {look?: {show?: string}}>[]
/** The words of reminders that are there now. */
let reminded: string
let end = () => {}
beforeEach(() => {
  vi.useFakeTimers({now: 1_000_000})
  ;[tries, written, reminded] = [[], [], '']
  localStorage.setItem('achat.notifications', '{"wanted":true}')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const registration = {getNotifications: async () => [], active: {postMessage: () => {}}, pushManager: {getSubscription: async () => null}}
  vi.stubGlobal('navigator', {userAgent: '', platform: '', maxTouchPoints: 0, onLine: true, serviceWorker: {getRegistration: async () => registration, ready: Promise.resolve(registration)}})
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {permission: 'granted', prototype: {}})
  vi.stubGlobal('keptForNotifications', {open: async () => ({put: async () => {}}), make: async () => ({
    match: async (path: string) => {
      if (path === '/me') await tries.shift()?.()
      if (!written.length) return undefined
      return path === '/me' ? Response.json({id: '@me:x'}) : path === '/rooms' ? Response.json(written.at(-1)) : undefined
    }, delete: async () => {}, keys: async () => [],
    put: async (path: string, value: Response) => {
      if (path === '/rooms') written.push(await value.json() as typeof written[number])
      if (path === '/reminded') reminded = await value.text()
    },
  })})
})
afterEach(() => {
  end()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const fails = async () => { throw new Error('The browser gave up.') }
const start = async () => {
  const layers = createLayers(resolveFacetRuntimeSync(messageNotificationsFeature))
  const listeners = new Set<() => void>()
  const rooms = [LAKE]
  const chat = standIn({rooms: () => rooms, ready: () => true, live: () => true, subscribe: listener => (listeners.add(listener), () => listeners.delete(listener)), threads: {settled: () => true, news: () => []}, people: {me: '@me:x'}, reactionNotifications: {isSettled: () => true}})
  const work = layers.read(backgroundFacet).find(({id}) => id === 'notifications-follow-rooms')!
  end = work.start(chat, {read: layers.read, broughtBy: layers.broughtBy, waiting: () => [], subscribe: layers.subscribe})
  await pass(0)
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  return {
    /** The chat says that something changed, and the rooms are the same. */
    change: async () => {
      listeners.forEach(listener => listener())
      await pass(0)
    },
    hide: async () => {
      layers.set('one', {kind: 'person', rooms: null}, bring(({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({show: 'nothing'})}), 'person', guard, () => {}))
      await pass(0)
    },
  }
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

it('tries again with a later change, and not with each', async () => {
  tries = [fails, fails]
  const {change} = await start()
  for (let i = 0; i < 20; i++) await change()
  expect([written.length, tries.length]).toEqual([0, 1])
  await pass(10_000)
  await change()
  expect([written.length, tries.length]).toEqual([0, 0])
  await pass(10_000)
  await change()
  expect(written).toHaveLength(1)
  await pass(10_000)
  await change()
  expect(written, 'nothing new since').toHaveLength(1)
})

it('hears at once of an extension that hides a room, also right after a try that failed', async () => {
  tries = [fails]
  const {hide} = await start()
  await hide()
  expect(written.at(-1)).toMatchObject({[LAKE.id]: {look: {show: 'nothing'}}})
})

it('tries no more if a later try worked while the failing one took long', async () => {
  let giveUp = () => {}
  tries = [() => new Promise((_, reject) => { giveUp = () => reject(new Error('It took too long.')) })]
  const {change} = await start()
  document.dispatchEvent(new Event('visibilitychange')) // somebody comes back, and all of it is left anew
  await pass(0)
  giveUp()
  await pass(0)
  expect(written).toHaveLength(1)
  await pass(20_000)
  await change()
  expect(written).toHaveLength(1)
})

it('leaves the words of a reminder only while no extension hides its chat, also if that could be kept only later', async () => {
  vi.stubGlobal('caches', {delete: async () => false})
  vi.stubGlobal('fetch', async () => Response.json({devices: []}))
  const reminder = {id: 'one', at: 2_000_000, roomId: LAKE.id, eventId: '$e', senderName: 'Bea', text: 'bring the boat', trustIssue: null}
  await syncReminderPushes({id: 'list', revision: 1, reminders: [reminder]}, {session: 'DEVICE1', registeredKeys: async () => []}, '@me:x')
  expect(reminded).toBe('')
  const {hide, change} = await start()
  expect(reminded).toContain('bring the boat')
  declineMessagePush()
  await pass(0)
  reminded = ''
  const registrar = {session: 'DEVICE1', register: async () => {}, unregister: async () => {}, isRegistered: async () => true}
  await showInNotifications(registrar, 'message').catch(() => {})
  await pass(0)
  expect(reminded, 'after they were off').toContain('bring the boat')
  tries = [fails]
  await hide()
  expect(reminded).toContain('bring the boat')
  await pass(10_000)
  await change()
  expect(reminded).toBe('{}')
  await forgetReminderPushes(() => true)
})

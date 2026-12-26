// @vitest-environment node
// What the app keeps on this device for reminders, and takes away again.
import {beforeEach, expect, it, vi} from 'vitest'
import type * as MessagePush from '@/features/messagePush'
import type * as ReminderPush from '@/features/reminderPush'

const NOW = 1000
const DAY = 24 * 60 * 60 * 1000
const SUBSCRIPTION = {endpoint: 'https://web.push.apple.com/phone', keys: {}}
const LIST = 'list'
const planned = (...reminders: ReturnType<typeof reminder>[]) => ({id: LIST, revision: 1, reminders})
const reminder = (id: string, at = NOW + 1) => ({id, at, roomId: '!r:x', eventId: '$e', roomName: 'Dinner'})
let told: {path: string; body: Record<string, unknown>}[]
let online: boolean
let stored: Map<string, string>
let cached: Map<string, string>
let shown: string[]
let clearReadNotifications: typeof MessagePush.clearReadNotifications
let syncReminderPushes: typeof ReminderPush.syncReminderPushes
let forgetReminderPushes: typeof ReminderPush.forgetReminderPushes

beforeEach(async () => {
  told = []
  online = true
  stored = new Map([['achat.notifications', '{"wanted":true}']])
  cached = new Map()
  shown = []
  const registration = {
    pushManager: {getSubscription: async () => ({toJSON: () => SUBSCRIPTION})},
    getNotifications: async () => shown.map(tag => ({tag, close: () => { shown = shown.filter(other => other !== tag) }})),
  }
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('Notification', {permission: 'granted'})
  vi.stubGlobal('caches', {
    open: async (name: string) => ({put: async (_: string, response: Response) => void cached.set(name, await response.text())}),
    delete: async (name: string) => cached.delete(name),
  })
  vi.stubGlobal('navigator', {userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration}})
  vi.stubGlobal('fetch', async (path: string, {body}: {body: string}) => {
    if (!online) throw new TypeError('Failed to fetch')
    told.push({path, body: JSON.parse(body)})
    return new Response(null, {status: 204})
  })
  vi.resetModules()
  ;({clearReadNotifications} = await import('@/features/messagePush'))
  ;({syncReminderPushes, forgetReminderPushes} = await import('@/features/reminderPush'))
})

it('tells the server when, and keeps what it’s about on this device', async () => {
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  expect(told).toEqual([{path: '/push/reminders/sync', body: {list: LIST, revision: 1, reminders: [{id: 'one', at: NOW + 1}], subscription: SUBSCRIPTION}}])
  expect(JSON.parse(cached.get('achat-reminders-v1')!)).toEqual({one: {roomId: '!r:x', eventId: '$e', roomName: 'Dinner'}})
})

it('still names one that has just become due, which the server may be about to send', async () => {
  await syncReminderPushes(planned(reminder('old', NOW), reminder('one', NOW + DAY)), () => NOW + DAY + 5)
  expect(told[0].body.reminders).toEqual([{id: 'one', at: NOW + DAY}])
})

it('tells the server nothing while notifications are off, except that they were turned off', async () => {
  stored.set('achat.notifications', '{"wanted":false}')
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  expect(told).toEqual([])
  stored.set('achat.reminder-push', JSON.stringify({list: LIST, endpoint: SUBSCRIPTION.endpoint}))
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  expect(told).toEqual([{path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}}])
})

it('ends the last person’s reminders here when someone else signs in, and leaves their other devices alone', async () => {
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  await syncReminderPushes(null, () => NOW)
  expect(told.slice(1)).toEqual([{path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}}])
})

it('takes down notifications only of reminders that were dealt with', async () => {
  shown = ['reminder:one', 'reminder:two', '!r:x']
  await syncReminderPushes(planned(reminder('one', 1)), () => NOW)
  expect(shown).toEqual(['reminder:one', '!r:x'])
  vi.stubGlobal('navigator', {...navigator, setAppBadge: async () => {}})
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  expect(shown, 'moved to a later time').toEqual(['!r:x'])
  shown = ['reminder:one', '!r:x']
  await clearReadNotifications([{id: '!r:x', unread: 0}])
  expect(shown, 'reading the room isn’t dealing with the reminder').toEqual(['reminder:one'])
})

it('leaves nothing behind when signing out, even offline', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  shown = ['reminder:one']
  online = false
  await forgetReminderPushes()
  expect([stored.has('achat.reminder-push'), cached.size, shown]).toEqual([false, 0, []])
  online = true
  await syncReminderPushes(planned(reminder('one')), () => NOW)
  await forgetReminderPushes()
  expect(told.at(-1)).toEqual({path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}})
})

it('also ends what a change still running told the server while signing out', async () => {
  const saving = syncReminderPushes(planned(reminder('one')), () => NOW)
  await Promise.all([forgetReminderPushes(), saving])
  expect(told.map(({path}) => path)).toEqual(['/push/reminders/sync', '/push/reminders/forget'])
  expect([stored.has('achat.reminder-push'), cached.size]).toEqual([false, 0])
})

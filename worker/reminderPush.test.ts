// @vitest-environment node
// What the app keeps on this device for reminders, and takes away again.
import {beforeEach, expect, it, vi} from 'vitest'
import {clearReadNotifications} from '@/features/messagePush'
import {forgetReminderPushes, syncReminderPushes} from '@/features/reminderPush'

const NOW = 1000
const reminder = (id: string, at = NOW + 1) => ({id, at, roomId: '!r:x', eventId: '$e', roomName: 'Dinner'})
let told: {path: string; body: Record<string, unknown>}[]
let online: boolean
let stored: Map<string, string>
let cached: Map<string, string>
let shown: string[]

beforeEach(() => {
  told = []
  online = true
  stored = new Map([['achat.notifications', '{"wanted":true}']])
  cached = new Map()
  shown = []
  const registration = {
    pushManager: {getSubscription: async () => ({toJSON: () => ({endpoint: 'https://web.push.apple.com/phone', keys: {}})})},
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
})

it('tells the server when, and keeps what it’s about on this device', async () => {
  await syncReminderPushes([reminder('one')], () => NOW)
  expect(told).toEqual([{path: '/push/reminders/set', body: {id: 'one', at: NOW + 1, subscription: {endpoint: 'https://web.push.apple.com/phone', keys: {}}}}])
  expect(JSON.parse(cached.get('achat-reminders-v1')!)).toEqual({one: {roomId: '!r:x', eventId: '$e', roomName: 'Dinner'}})
  await syncReminderPushes([reminder('one')], () => NOW)
  expect(told, 'nothing new to tell').toHaveLength(1)
})

it('doesn’t cancel one that has just become due, which the server may still be about to send', async () => {
  await syncReminderPushes([reminder('one')], () => NOW)
  await syncReminderPushes([reminder('one')], () => NOW + 5)
  expect(told).toHaveLength(1)
})

it('takes down notifications only of reminders that were dealt with', async () => {
  shown = ['reminder:one', 'reminder:two', '!r:x']
  await syncReminderPushes([reminder('one', 1)], () => NOW)
  expect(shown).toEqual(['reminder:one', '!r:x'])
  vi.stubGlobal('navigator', {...navigator, setAppBadge: async () => {}})
  await clearReadNotifications([{id: '!r:x', unread: 0}])
  expect(shown, 'reading the room isn’t dealing with the reminder').toEqual(['reminder:one'])
})

it('leaves nothing behind when signing out, even offline', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await syncReminderPushes([reminder('one')], () => NOW)
  shown = ['reminder:one']
  online = false
  await forgetReminderPushes()
  expect([stored.has('achat.reminder-push'), cached.size, shown]).toEqual([false, 0, []])
  online = true
  await syncReminderPushes([reminder('one')], () => NOW)
  await forgetReminderPushes()
  expect(told.at(-1)).toEqual({path: '/push/reminders/forget', body: {endpoint: 'https://web.push.apple.com/phone'}})
})

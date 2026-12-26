// @vitest-environment node
// What the app keeps on this device for reminders, and takes away again.
import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from '@/chat/core'
import {fakeEngine} from '@/chat/engine.testing'
import {createNotifications} from '@/chat/notifications'
import type * as MessagePush from '@/features/messagePush'
import type * as ReminderPush from '@/features/reminderPush'

const NOW = 1000
const DAY = 24 * 60 * 60 * 1000
const SUBSCRIPTION = {endpoint: 'https://web.push.apple.com/phone', keys: {p256dh: 'own-key', auth: 'auth'}}
const SESSION = 'DEVICE1'
const ON = JSON.stringify({wanted: true, registered: {key: 'own-key', session: SESSION}})
const OFF = JSON.stringify({wanted: false})
const LIST = 'list'
const achat = (pushkey: string) => ({app_id: 'dev.achat.web', pushkey})
const planned = (...reminders: ReturnType<typeof reminder>[]) => ({id: LIST, revision: 1, reminders})
const reminder = (id: string, at = NOW + 1) => ({id, at, roomId: '!r:x', eventId: '$e', roomName: 'Dinner'})
let told: {path: string; body: Record<string, unknown>}[]
let online: boolean
/** Push keys of the devices that the Worker wakes for this list. */
let woken: string[]
/** The homeserver's list of all of this person's pushers. Null when it doesn't answer. */
let pushers: {app_id: string; pushkey: string}[] | null
let stored: Map<string, string>
let cached: Map<string, string>
let shown: string[]
let clearReadNotifications: typeof MessagePush.clearReadNotifications
let sync: (planned: ReminderPush.PlannedReminders | null, now?: () => number) => Promise<void>
let forgetReminderPushes: typeof ReminderPush.forgetReminderPushes

beforeEach(async () => {
  told = []
  online = true
  woken = []
  pushers = [achat('own-key')]
  stored = new Map([['achat.notifications', ON]])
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
    return path.endsWith('/sync') ? Response.json({devices: woken}) : new Response(null, {status: 204})
  })
  vi.resetModules()
  ;({clearReadNotifications} = await import('@/features/messagePush'))
  const {engine} = fakeEngine({push: {webPushers: async () => {
    if (!pushers) throw new Error('The homeserver didn’t answer')
    return pushers
  }}})
  const homeserver = createNotifications({engine, deviceId: SESSION} as ChatCore)
  const reminderPush = await import('@/features/reminderPush')
  forgetReminderPushes = reminderPush.forgetReminderPushes
  sync = (planned, now = () => NOW) => reminderPush.syncReminderPushes(planned, homeserver, now)
})

it('tells the server when, and keeps what it’s about on this device', async () => {
  await sync(planned(reminder('one')))
  expect(told).toEqual([{path: '/push/reminders/sync', body: {list: LIST, revision: 1, reminders: [{id: 'one', at: NOW + 1}], subscription: SUBSCRIPTION}}])
  expect(JSON.parse(cached.get('achat-reminders-v1')!)).toEqual({one: {roomId: '!r:x', eventId: '$e', roomName: 'Dinner'}})
})

it('still names one that has just become due, which the server may be about to send', async () => {
  await sync(planned(reminder('old', NOW), reminder('one', NOW + DAY)), () => NOW + DAY + 5)
  expect(told[0].body.reminders).toEqual([{id: 'one', at: NOW + DAY}])
})

it('tells the server nothing while notifications are off, except that they were turned off', async () => {
  stored.set('achat.notifications', OFF)
  pushers = []
  await sync(planned(reminder('one')))
  expect(told).toEqual([])
  stored.set('achat.reminder-push', JSON.stringify({list: LIST, endpoint: SUBSCRIPTION.endpoint}))
  await sync(planned(reminder('one')))
  await sync(planned(reminder('one')))
  expect(told).toEqual([{path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}}])
})

it('ends the last person’s reminders here when someone else signs in, and leaves their other devices alone', async () => {
  await sync(planned(reminder('one')))
  await sync(null)
  expect(told.slice(1)).toEqual([{path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}}])
})

it('takes down notifications only of reminders that were dealt with', async () => {
  shown = ['reminder:one', 'reminder:two', '!r:x']
  await sync(planned(reminder('one', 1)))
  expect(shown).toEqual(['reminder:one', '!r:x'])
  vi.stubGlobal('navigator', {...navigator, setAppBadge: async () => {}})
  await sync(planned(reminder('one')))
  expect(shown, 'moved to a later time').toEqual(['!r:x'])
  shown = ['reminder:one', '!r:x']
  await clearReadNotifications([{id: '!r:x', unread: 0}])
  expect(shown, 'reading the room isn’t dealing with the reminder').toEqual(['reminder:one'])
})

it('leaves nothing behind when signing out, even offline', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await sync(planned(reminder('one')))
  shown = ['reminder:one']
  online = false
  await forgetReminderPushes()
  expect([stored.has('achat.reminder-push'), cached.size, shown]).toEqual([false, 0, []])
  online = true
  await sync(planned(reminder('one')))
  await forgetReminderPushes()
  expect(told.at(-1)).toEqual({path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}})
})

it('also ends what a change still running told the server while signing out', async () => {
  const saving = sync(planned(reminder('one')))
  await Promise.all([forgetReminderPushes(), saving])
  expect(told.map(({path}) => path)).toEqual(['/push/reminders/sync', '/push/reminders/forget'])
  expect([stored.has('achat.reminder-push'), cached.size]).toEqual([false, 0])
})

const paths = () => told.map(({path, body}) => [path.split('/').at(-1), body.key ?? body.subscription ?? null])

it('tells the server what changed where notifications are off, if they are on elsewhere, without a push address', async () => {
  stored.set('achat.notifications', OFF)
  pushers = [achat('phone-key')]
  woken = ['phone-key']
  await sync(planned(reminder('one')))
  expect(told).toEqual([{path: '/push/reminders/sync', body: {list: LIST, revision: 1, reminders: [{id: 'one', at: NOW + 1}]}}])
})

it('ends the reminders of a device that was signed out from elsewhere, whether notifications are on here or not', async () => {
  woken = ['own-key', 'phone-key']
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', SUBSCRIPTION], ['forget', 'phone-key']])
  expect(told[1].body).toEqual({list: LIST, key: 'phone-key'})
  stored.set('achat.notifications', OFF)
  stored.delete('achat.reminder-push')
  told = []
  pushers = [achat('tablet-key')]
  woken = ['tablet-key', 'phone-key']
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null], ['forget', 'phone-key']])
})

it('says once that nobody is left to wake, and nothing after that', async () => {
  stored.set('achat.notifications', OFF)
  pushers = [achat('phone-key')]
  woken = ['phone-key']
  await sync(planned(reminder('one')))
  told = []
  pushers = []
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null], ['forget', 'phone-key']])
  told = []
  await sync(planned(reminder('one')))
  expect(told).toEqual([])
})

it('never tells the server about other apps’ pushers', async () => {
  const element = {app_id: 'im.vector.app.android', pushkey: 'element-key'}
  pushers = [element]
  stored.set('achat.notifications', OFF)
  await sync(planned(reminder('one')))
  expect(told, 'they aren’t a reason to tell it anything either').toEqual([])
  pushers = [achat('phone-key'), element, achat('new-key')]
  woken = ['phone-key', 'old-key']
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null], ['forget', 'old-key']])
  expect(JSON.stringify(told)).not.toMatch(/element-key|new-key/)
})

it('ends nobody’s reminders when the homeserver doesn’t answer, or leaves out this very device', async () => {
  woken = ['own-key', 'phone-key']
  pushers = null
  await expect(sync(planned(reminder('one')))).rejects.toThrow('didn’t answer')
  pushers = []
  await sync(planned(reminder('one')))
  expect(paths(), 'the times it still tells').toEqual([['sync', SUBSCRIPTION], ['sync', SUBSCRIPTION]])
})

it('goes by a homeserver’s list that is newer than what the server knows, so a phone that has just registered stays', async () => {
  stored.set('achat.notifications', OFF)
  pushers = [achat('old-key')]
  const {fetch: answer} = globalThis
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    // While this device is telling it, the phone registers a new key at the homeserver, then here.
    pushers = [achat('new-key')]
    woken = ['new-key']
    return answer(...args)
  })
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null]])
})

it('has the server wake this device only once the homeserver has its key, so nobody takes it for one that’s gone', async () => {
  for (const registered of [undefined, {key: 'old-key', session: SESSION}, {key: 'own-key', session: 'BEFORE'}]) {
    stored.set('achat.notifications', JSON.stringify({wanted: true, registered}))
    await sync(planned(reminder('one')))
    expect(told.pop()!.body, JSON.stringify(registered)).not.toHaveProperty('subscription')
  }
  stored.set('achat.notifications', ON)
  await sync(planned(reminder('one')))
  expect(told.pop()!.body).toHaveProperty('subscription')
})

it('tells the server what changed even where the browser has no notifications at all', async () => {
  vi.stubGlobal('navigator', {userAgent: 'Desktop', platform: 'Linux', maxTouchPoints: 0})
  pushers = [achat('phone-key')]
  woken = ['phone-key']
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null]])
})

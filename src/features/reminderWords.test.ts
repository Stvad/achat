// @vitest-environment node
// How long the words of a reminder's message stay on this device, with the real storage (public/sw/kept.js).
import {IDBFactory} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type * as MessagePush from './messagePush'
import type * as ReminderPush from './reminderPush'

const WORDS = 'can you bring the tickets?'
const ME = '@me:x'
const homeserver = {session: 'DEVICE1', registeredKeys: async () => []}
const registrar = {session: 'DEVICE1', register: async () => {}, unregister: async () => {}, isRegistered: async () => true}
const reminder = (over: object = {}) => ({id: 'one', at: Date.now() + 60_000, roomId: '!r:x', eventId: '$e', roomName: 'Dinner', senderName: 'Bea', text: WORDS, trustIssue: null, ...over})
const planned = (...reminders: ReturnType<typeof reminder>[]) => ({id: 'list', revision: 1, reminders})
let push: typeof MessagePush
let reminders: typeof ReminderPush
let stored: Map<string, string>
/** Notifications on the screen. */
let shown: {tag: string; data?: object}[]

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  stored = new Map([['achat.notifications', JSON.stringify({wanted: true})]])
  shown = []
  const registration = {
    pushManager: {getSubscription: async () => ({toJSON: () => ({endpoint: 'https://web.push.apple.com/phone', keys: {p256dh: 'key', auth: 'auth'}}), unsubscribe: async () => true})},
    getNotifications: async () => shown.map(one => ({...one, close: () => { shown = shown.filter(other => other !== one) }})),
  }
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('keptForNotifications', undefined)
  vi.stubGlobal('caches', {has: async () => false, delete: async () => false})
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('Notification', {permission: 'granted'})
  vi.stubGlobal('navigator', {userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration}})
  vi.stubGlobal('fetch', async () => Response.json({devices: []}))
  vi.resetModules()
  push = await import('./messagePush')
  reminders = await import('./reminderPush')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Look = MessagePush.KnownLook | null
const follow = async (look: Look = null, id = '!r:x') => {
  await push.rememberRooms(push.openKept(), ME, async () => [{id, name: 'Dinner', personId: null, encrypted: true, look, looks: {}}])
  await reminders.rememberReminders()
}
const sync = (...all: ReturnType<typeof reminder>[]) => reminders.syncReminderPushes(planned(...all), homeserver, ME)
const everything = async () => {
  const databases = await indexedDB.databases()
  return JSON.stringify(await Promise.all(databases.map(async ({name}) => {
    const opening = indexedDB.open(name!)
    await new Promise(resolve => { opening.onsuccess = resolve })
    const asked = opening.result.transaction('kept').objectStore('kept').getAll()
    await new Promise(resolve => { asked.onsuccess = resolve })
    opening.result.close()
    return asked.result as unknown
  })))
}
const isThere = async (words = WORDS) => (await everything()).includes(words)

it('keeps who wrote it and what for the notification, once the chat is known not to be hidden', async () => {
  await sync(reminder())
  expect(await isThere(), 'nobody knows yet').toBe(false)
  await follow()
  expect([await isThere(), await isThere('Bea')]).toEqual([true, true])
})

it.each<[string, () => Promise<unknown>]>([
  ['somebody signs out', () => push.forgetNotifications(() => true)],
  ['the server has ended the login', () => reminders.forgetReminderPushes(() => true)],
  ['notifications are turned off', () => push.turnOffMessagePush(registrar)],
  ['notifications show less', () => push.showInNotifications(registrar, 'name')],
  ['notifications show less, and it hears of the reminder again', () => push.showInNotifications(registrar, 'name').then(() => sync(reminder()))],
  ['notifications show the least', () => push.showInNotifications(registrar, 'nothing')],
  ['it’s done or removed, also elsewhere', () => sync()],
  ['another message has its place', () => sync(reminder({id: 'two', eventId: '$f', text: 'and the map', senderName: 'Ada'}))],
  ['an extension hides the chat', () => follow({show: 'nothing'})],
  ['an extension has it say only who', () => follow({show: 'name'})],
  ['notifications are blocked, also while achat runs', () => {
    vi.stubGlobal('Notification', {permission: 'denied'})
    return sync(reminder())
  }],
])('has them no longer when %s', async (_, act) => {
  await follow()
  await sync(reminder())
  expect(await isThere()).toBe(true)
  await act()
  expect([await isThere(), await isThere('Bea')]).toEqual([false, false])
})

it('writes none that achat hides anywhere else, nor any that may not be from whom it says if that’s wanted', async () => {
  await follow()
  await sync(reminder({trustIssue: {level: 'warning', text: 'Not encrypted'}}))
  expect([await isThere(), await isThere('Bea')]).toEqual([false, false])
  const unsure = reminder({trustIssue: {level: 'sign', text: 'Unlocked later'}})
  await sync(unsure)
  expect(await isThere()).toBe(true)
  await push.showOnlyCertain(true)
  await sync(unsure)
  expect(await isThere()).toBe(false)
  await sync(reminder())
  expect(await isThere()).toBe(true)
})

it('goes on with the server when the storage fails', async () => {
  const asked = vi.fn(async () => Response.json({devices: []}))
  vi.stubGlobal('fetch', asked)
  vi.stubGlobal('indexedDB', {databases: async () => { throw new Error('no') }, open: () => { throw new Error('no') }})
  stored.set('achat.notifications', JSON.stringify({wanted: true, registered: {key: 'key', session: 'DEVICE1'}}))
  await sync(reminder())
  expect(asked).toHaveBeenCalled()
})

it('writes nothing more once the server has ended the login, in the middle of it', async () => {
  await follow()
  const {keptForNotifications: storage} = globalThis as unknown as {keptForNotifications: {make: typeof push.openKept}}
  let ending: Promise<void> | undefined
  vi.spyOn(storage, 'make').mockImplementationOnce(async () => {
    const place = await push.lookAtKept()
    return {...place, put: async (path: string, value: Response) => {
      await place.put(path, value)
      await (ending ??= reminders.forgetReminderPushes(() => true))
    }} as MessagePush.Kept
  })
  await sync(reminder())
  expect(ending).toBeDefined()
  expect(await isThere('$e')).toBe(false)
  expect(await isThere()).toBe(false)
})

it('clears them also while the browser’s cache never answers, and holds up nothing', async () => {
  await follow()
  await sync(reminder())
  vi.stubGlobal('caches', {has: async () => false, delete: (name: string) => (name === 'achat-reminders-v1' ? new Promise(() => {}) : Promise.resolve(false))})
  await sync(reminder({id: 'two', text: 'and the map'}))
  expect([await isThere(), await isThere('and the map')]).toEqual([false, true])
  await push.turnOffMessagePush(registrar)
  expect(await isThere('and the map')).toBe(false)
})

it('leaves nothing with somebody else’s, whom it doesn’t know of yet', async () => {
  await push.rememberRooms(push.openKept(), '@you:x', async () => [{id: '!r:x', name: 'Dinner', personId: null, encrypted: true, look: null, looks: {}}])
  await sync(reminder())
  expect([await isThere(), await isThere('$e')]).toEqual([false, false])
})

it('makes no storage where notifications are off', async () => {
  push.declineMessagePush()
  await sync(reminder())
  expect(await indexedDB.databases()).toEqual([])
})

it('leaves what’s there if it isn’t wanted any more that it goes', async () => {
  await follow()
  await sync(reminder())
  await reminders.forgetReminderPushes(() => false)
  expect(await isThere()).toBe(true)
})

it('takes a notification with them off the screen once notifications are off, and leaves one without', async () => {
  shown = [{tag: 'reminder:one', data: {roomId: '!r:x', show: 'message'}}, {tag: 'reminder:two', data: {roomId: '!r:x'}}]
  await push.turnOffMessagePush(registrar)
  expect(shown.map(({tag}) => tag)).toEqual(['reminder:two'])
})

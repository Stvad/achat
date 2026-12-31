// @vitest-environment node
// The app's side (src/features/reminderPush.ts) talking to the real Worker code.
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type * as ReminderPush from '@/features/reminderPush'
import {fuzz, mostly} from '@/fuzz.testing'
import {createTestDatabase} from './database.testing'
import {createPhone} from './decrypt.testing'
import worker from './index'
import {createVapidKey} from './webpush'

// One person's phone and laptop share a list of reminders. They hear of changes late, lose their
// connection or their subscription, have notifications turned on and off, and are signed out from
// elsewhere, which the homeserver knows and nobody tells our server. The list can begin anew, when nobody
// has the key to the old one. Once those still signed in have
// caught up, the server wakes exactly the devices that want it, for exactly what's still to come.

const APP = 'https://achat.example'
const NOW = Date.UTC(2026, 11, 26)
const KEYS = await Promise.all(Array.from({length: 30}, async () => (await createPhone()).keys))
const VAPID_PRIVATE_KEY = JSON.stringify(await createVapidKey())

const step = fc.record({
  act: fc.constantFrom('set', 'set', 'set', 'remove', 'remove', 'sync', 'sync', 'sync', 'notifications', 'replaced', 'restart', 'signed out', 'signed out', 'new list'),
  device: fc.nat(1), reminder: fc.nat(2), hours: fc.integer({min: -1, max: 3}), ok: mostly,
  /** The server hears it, but its answer gets lost. */
  heard: fc.boolean(),
  /** Whether this device has heard of the others' changes. Someone who changes something has. */
  late: fc.boolean(),
})

interface Device {
  name: string
  stored: Map<string, string>
  endpoint: string
  keys: typeof KEYS[number]
  on: boolean
  /** Null while signed out. */
  session: string | null
  /** The key that the homeserver has for it, as far as it knows. */
  registered?: {key: string; session: string}
}

fuzz('the server wakes the devices that want it, for what is still to come', 60, fc.asyncProperty(fc.array(step, {minLength: 5, maxLength: 20}), async steps => {
  const database = createTestDatabase()
  const devices: Device[] = ['phone', 'laptop'].map((name, which) => ({name, stored: new Map(), endpoint: `https://web.push.apple.com/${name}`, keys: KEYS[which], on: true, session: `${name} 0`}))
  let device = devices[0]
  let ok = true
  let isHeard = true
  let made = devices.length
  /** What the homeserver has: which device's sign-in each push key came from. */
  const pushers = new Map<string, string>()
  /** As src/features/messagePush.ts does, before anything is said to our server. */
  const register = () => {
    if (!ok || !device.session) return
    pushers.forEach((session, key) => { if (session === device.session && (!device.on || key !== device.keys.p256dh)) pushers.delete(key) })
    if (!device.on) return void (device.registered = undefined)
    pushers.set(device.keys.p256dh, device.session)
    device.registered = {key: device.keys.p256dh, session: device.session}
  }
  /** The list that each device told our server of last, if it knows of a device to wake for it. About any other list it
   *  says nothing once the last such device is gone. */
  const aware = new Map<Device, string>()
  const registration = {
    getNotifications: async () => [],
    pushManager: {getSubscription: async () => (device.on ? {toJSON: () => ({endpoint: device.endpoint, keys: device.keys})} : null)},
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'achat.notifications' ? JSON.stringify({wanted: device.on, registered: device.registered}) : device.stored.get(key) ?? null),
    setItem: (key: string, value: string) => device.stored.set(key, value), removeItem: (key: string) => device.stored.delete(key),
  })
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('caches', {delete: async () => true})
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => undefined, put: async () => {}}), open: async () => ({match: async () => undefined, put: async () => {}})})
  vi.stubGlobal('Notification', {permission: 'granted'})
  vi.stubGlobal('navigator', {userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration}})
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const answer = ok || isHeard ? await worker.fetch(new Request(APP + path, {...init, headers: {origin: APP}}), {ASSETS: {fetch}, DB: database.db, VAPID_PRIVATE_KEY}) : null
    if (!ok) throw new TypeError('Failed to fetch')
    return answer
  })
  const list = new Map<string, number>()
  const ids = Array.from({length: 3}, () => crypto.randomUUID() as string)
  let app: typeof ReminderPush
  const start = async () => {
    vi.resetModules()
    app = await import('@/features/reminderPush')
  }
  /** What a device that is late still goes by. */
  let before: ReminderPush.PlannedReminders = {id: crypto.randomUUID(), revision: 0, reminders: []}
  let newest = before
  const sync = async (planned = newest) => {
    const homeserver = {session: device.session!, registeredKeys: async () => {
      if (!ok) throw new Error('offline')
      return [...pushers.keys()]
    }}
    await app!.syncReminderPushes(planned, homeserver, () => NOW).catch(() => {})
    if (ok && pushers.size) aware.set(device, planned.id)
    else if (ok) aware.delete(device)
  }
  try {
    await start()
    for (const {act, device: which, reminder, hours, ok: works, heard, late} of steps) {
      const id = ids[reminder]
      // Whoever changes something syncs right away, if it can.
      ok = works
      isHeard = heard
      if (devices[which] !== device) {
        device = devices[which]
        await start()
      }
      if (act === 'signed out' && device.session && devices.every(({session}) => session)) {
        pushers.forEach((session, key) => { if (session === device.session) pushers.delete(key) })
        device.session = null
        continue
      }
      device.session ??= `${device.name} ${++made}` // signed in again, with the same subscription
      const isChange = ['set', 'remove', 'new list'].includes(act)
      if (act === 'set') list.set(id, NOW + hours * 3_600_000)
      else if (act === 'remove') {
        list.delete(id)
        ids[reminder] = crypto.randomUUID() // the next one for the same message is another
      }
      else if (act === 'new list') list.clear()
      else if (act === 'notifications') device.on = !device.on
      else if (act === 'replaced') [device.endpoint, device.keys] = [`https://web.push.apple.com/${device.name}${++made}`, KEYS[made]]
      else if (act === 'restart') await start()
      if (isChange) {
        before = newest
        newest = {...(act === 'new list' ? {id: crypto.randomUUID(), revision: 1} : {id: before.id, revision: before.revision + 1}), reminders: [...list].map(([id, at]) => ({id, at, roomId: '!r', eventId: '$e', senderName: 'Bea', text: 'hello', trustIssue: null}))}
      }
      register()
      await sync(late && !isChange ? before : newest)
    }
    ok = true
    const signedIn = devices.filter(({session}) => session)
    const willTell = signedIn.some(device => device.on || aware.get(device) === newest.id)
    for (device of [...signedIn, ...signedIn]) {
      await start()
      register()
      await sync()
    }
    if (!willTell) return // the limit in docs/decisions/0011-reminders.md
    const wanted = signedIn.filter(({on}) => on).flatMap(({endpoint}) => [...list].filter(([, at]) => at > NOW).map(([id, at]) => [endpoint, id, at]))
    // A device that was signed out before it heard of a new list may still be in the old one.
    const isTold = new Set(signedIn.map(({endpoint}) => endpoint))
    const rows = database.rows('SELECT * FROM reminders').filter(({list, endpoint}) => list === newest.id || isTold.has(endpoint as string)).map(({endpoint, id, due_at}) => [endpoint, id, due_at])
    expect(rows.filter(([, , at]) => (at as number) > NOW).sort()).toEqual(wanted.sort())
    const known = new Set(list.keys())
    expect(rows.filter(([, id]) => !known.has(id as string)), 'nothing is left of those that were removed').toEqual([])
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))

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
// connection or their subscription, and have notifications turned on and off. Once both have caught up,
// the server wakes exactly the devices that want it, for exactly what's still to come.

const APP = 'https://achat.example'
const NOW = Date.UTC(2026, 11, 26)
const {keys} = await createPhone()
const LIST = '22222222-2222-4222-8222-222222222222'
const VAPID_PRIVATE_KEY = JSON.stringify(await createVapidKey())

const step = fc.record({
  act: fc.constantFrom('set', 'set', 'set', 'remove', 'remove', 'sync', 'sync', 'sync', 'notifications', 'replaced', 'restart'),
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
  on: boolean
}

fuzz('the server wakes the devices that want it, for what is still to come', 60, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  const database = createTestDatabase()
  const devices: Device[] = ['phone', 'laptop'].map(name => ({name, stored: new Map(), endpoint: `https://web.push.apple.com/${name}`, on: true}))
  let device = devices[0]
  let ok = true
  let isHeard = true
  let made = 0
  const registration = {
    getNotifications: async () => [],
    pushManager: {getSubscription: async () => (device.on ? {toJSON: () => ({endpoint: device.endpoint, keys})} : null)},
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'achat.notifications' ? JSON.stringify({wanted: device.on}) : device.stored.get(key) ?? null),
    setItem: (key: string, value: string) => device.stored.set(key, value), removeItem: (key: string) => device.stored.delete(key),
  })
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('caches', {open: async () => ({put: async () => {}}), delete: async () => true})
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
  let before: ReminderPush.PlannedReminders = {id: LIST, revision: 0, reminders: []}
  let newest = before
  const sync = (planned = newest) => app!.syncReminderPushes(planned, () => NOW).catch(() => {})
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
      const isChange = act === 'set' || act === 'remove'
      if (act === 'set') list.set(id, NOW + hours * 3_600_000)
      else if (act === 'remove') {
        list.delete(id)
        ids[reminder] = crypto.randomUUID() // the next one for the same message is another
      }
      else if (act === 'notifications') device.on = !device.on
      else if (act === 'replaced') device.endpoint = `https://web.push.apple.com/${device.name}${++made}`
      else if (act === 'restart') await start()
      if (isChange) {
        before = newest
        newest = {id: LIST, revision: before.revision + 1, reminders: [...list].map(([id, at]) => ({id, at, roomId: '!r', eventId: '$e'}))}
      }
      await sync(late && !isChange ? before : newest)
    }
    ok = true
    for (device of [...devices, ...devices]) {
      await start()
      await sync()
    }
    const wanted = devices.filter(({on}) => on).flatMap(({endpoint}) => [...list].filter(([, at]) => at > NOW).map(([id, at]) => [endpoint, id, at]))
    const rows = database.rows('SELECT * FROM reminders').map(({endpoint, id, due_at}) => [endpoint, id, due_at])
    expect(rows.filter(([, , at]) => (at as number) > NOW).sort()).toEqual(wanted.sort())
    const known = new Set(list.keys())
    expect(rows.filter(([, id]) => !known.has(id as string)), 'nothing is left of those that were removed').toEqual([])
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))

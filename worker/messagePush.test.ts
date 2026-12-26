// @vitest-environment node
// Message notifications and the delivery test sharing one browser subscription.
import {beforeEach, describe, expect, it, vi} from 'vitest'
import type * as MessagePush from '@/features/messagePush'
import type * as PushTest from '@/features/pushTestDevice'

const SESSION = 'DEVICE1'
let subscription: {key: string} | null
let made: number
let mayAsk: boolean
let permission: NotificationPermission
let stored: Map<string, string>
/** What the homeserver has registered, key to endpoint. */
let server: Map<string, string>
/** Stands for the window too. */
let page: EventTarget & {visibilityState: string}
let messages: typeof MessagePush
let test: typeof PushTest

const registrar = {
  session: SESSION,
  register: async ({endpoint, key}: {endpoint: string; key: string}) => void server.set(key, endpoint),
  unregister: async (key: string) => void server.delete(key),
  isRegistered: async (key: string) => server.has(key),
}

const asSubscription = (key: string) => ({
  endpoint: `https://web.push.apple.com/${key}`,
  unsubscribe: async () => { subscription = null; return true },
  toJSON: () => ({endpoint: `https://web.push.apple.com/${key}`, keys: {p256dh: key, auth: 'auth'}}),
})
const pushManager = {
  getSubscription: async () => subscription && asSubscription(subscription.key),
  subscribe: async () => {
    subscription = {key: `key${++made}`}
    return asSubscription(subscription.key)
  },
}

/** As after closing and reopening the app: storage survives, everything in memory doesn't. */
const openApp = async () => {
  vi.resetModules()
  messages = await import('@/features/messagePush')
  test = await import('@/features/pushTestDevice')
}

beforeEach(async () => {
  subscription = null
  made = 0
  mayAsk = true
  permission = 'default'
  stored = new Map()
  server = new Map()
  const registration = {pushManager, active: {postMessage: () => {}}}
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
  page = Object.assign(new EventTarget(), {visibilityState: 'visible'})
  vi.stubGlobal('document', page)
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('Notification', {
    get permission() { return permission },
    requestPermission: async () => (permission = mayAsk ? 'granted' : 'denied'),
  })
  vi.stubGlobal('navigator', {
    userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, onLine: true,
    serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => ({...registration, getNotifications: async () => []})},
  })
  vi.stubGlobal('fetch', async (path: string) => Response.json(path === '/push/key' ? {publicKey: 'public'} : {endsAt: Date.now() + 1e9}))
  await openApp()
})

const startAndSettle = async () => {
  const stop = messages.keepMessagePushWorking(registrar)
  await test.checkOnStart() // queued behind it
  return stop
}

describe('message notifications', () => {
  it('registers this device when turned on, and removes it when turned off', async () => {
    expect(messages.messagePushState()).toEqual({kind: 'off', asked: false})
    await messages.turnOnMessagePush(registrar)
    expect(messages.messagePushState()).toEqual({kind: 'on'})
    expect([...server]).toEqual([['key1', 'https://web.push.apple.com/key1']])
    await messages.turnOffMessagePush(registrar)
    expect(messages.messagePushState()).toEqual({kind: 'off', asked: true})
    expect([server.size, subscription]).toEqual([0, null])
  })

  it('does nothing at start unless it was turned on', async () => {
    await startAndSettle()
    messages.declineMessagePush()
    await startAndSettle()
    expect([made, server.size]).toEqual([0, 0])
    expect(messages.messagePushState()).toEqual({kind: 'off', asked: true})
  })

  it('ends the subscription at sign-out even if the server never hears of it', async () => {
    const deleted: string[] = []
    vi.stubGlobal('caches', {delete: async (name: string) => deleted.push(name)})
    await messages.turnOnMessagePush(registrar)
    await messages.forgetNotifications()
    expect(subscription).toBeNull()
    expect(server.size, 'the server was not told').toBe(1)
    expect(deleted).toEqual(['achat-room-names-v1'])
    expect(messages.messagePushState(), 'the next account is asked again').toEqual({kind: 'off', asked: false})
    await startAndSettle()
    expect(made, 'and nothing comes back by itself').toBe(1)
  })

  it('clears local data at sign-out without waiting for a change that hangs', async () => {
    const deleted: string[] = []
    vi.stubGlobal('caches', {delete: async (name: string) => deleted.push(name)})
    let finish = () => {}
    const slow = {...registrar, register: () => new Promise<void>(resolve => { finish = resolve })}
    const turningOn = messages.turnOnMessagePush(slow)
    await vi.waitFor(() => expect(made).toBe(1))
    const forgetting = messages.forgetNotifications()
    await vi.waitFor(() => expect(deleted).toEqual(['achat-room-names-v1']))
    finish()
    await Promise.all([turningOn, forgetting])
    expect(subscription).toBeNull()
    expect(messages.messagePushState()).toEqual({kind: 'off', asked: false})
  })

  it('leaves the delivery test its subscription at sign-out', async () => {
    vi.stubGlobal('caches', {delete: async () => true})
    await messages.turnOnMessagePush(registrar)
    await test.turnOn('Phone')
    await messages.forgetNotifications()
    expect(subscription).toEqual({key: 'key1'})
  })

  it('says so when the person refuses permission', async () => {
    mayAsk = false
    await expect(messages.turnOnMessagePush(registrar)).rejects.toThrow('blocked')
    expect(server.size).toBe(0)
  })

  it('gets a new subscription at start when the server dropped the old one as dead', async () => {
    await messages.turnOnMessagePush(registrar)
    server.clear()
    await openApp()
    await startAndSettle()
    expect([...server.keys()]).toEqual(['key2'])
  })

  it('keeps the subscription when someone signed in again', async () => {
    await messages.turnOnMessagePush(registrar)
    server.clear()
    await openApp()
    messages.keepMessagePushWorking({...registrar, session: 'DEVICE2'})
    await vi.waitFor(() => expect([...server.keys()]).toEqual(['key1']))
  })

  it.each(['online', 'visibilitychange'])('tries again after it failed at start, on %s, until it’s stopped', async event => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await messages.turnOnMessagePush(registrar)
    subscription = null
    await openApp()
    let tries = 0
    let works = false
    const flaky = {...registrar, register: async (target: Parameters<typeof registrar.register>[0]) => {
      tries++
      if (!works) throw new Error('Bad gateway')
      await registrar.register(target)
    }}
    /** How often it tried because of that. */
    const triesAfter = async (act: () => unknown) => {
      const before = tries
      act()
      for (let i = 0; i < 3; i++) await test.checkOnStart() // queued behind it
      return tries - before
    }
    const comeBack = () => page.dispatchEvent(new Event(event))
    let stop = () => {}
    await triesAfter(() => { stop = messages.keepMessagePushWorking(flaky) })
    page.visibilityState = 'hidden'
    expect(await triesAfter(comeBack), 'nobody is looking').toBe(0)
    page.visibilityState = 'visible'
    expect(await triesAfter(comeBack)).toBeGreaterThan(0)
    stop()
    expect(await triesAfter(comeBack), 'after the end').toBe(0)
    await triesAfter(() => { stop = messages.keepMessagePushWorking(flaky) })
    works = true
    await triesAfter(comeBack)
    expect([...server.keys()]).toEqual([subscription!.key])
    expect(await triesAfter(comeBack), 'once it has worked').toBe(0)
    stop()
  })

  it('registers a subscription that vanished and came back different, and removes the old one', async () => {
    await messages.turnOnMessagePush(registrar)
    subscription = null
    await openApp()
    await startAndSettle()
    expect([...server.keys()]).toEqual(['key2'])
  })
})

describe('sharing the subscription with the delivery test', () => {
  it('survives the test being turned off', async () => {
    await messages.turnOnMessagePush(registrar)
    await test.turnOn('Phone')
    await test.turnOff()
    expect(subscription).toEqual({key: 'key1'})
    expect(server.has('key1')).toBe(true)
  })

  it('leaves the test working when turned off', async () => {
    await test.turnOn('Phone')
    await messages.turnOnMessagePush(registrar)
    await messages.turnOffMessagePush(registrar)
    expect(subscription).toEqual({key: 'key1'})
    expect(server.size).toBe(0)
    await test.turnOff()
    expect(subscription).toBeNull()
  })

  it('follows when the test replaces the subscription', async () => {
    await messages.turnOnMessagePush(registrar)
    const stop = await startAndSettle()
    subscription = null
    await test.turnOn('Phone')
    await vi.waitFor(() => expect([...server.keys()]).toEqual(['key2']))
    expect(made).toBe(2)
    stop()
  })
})

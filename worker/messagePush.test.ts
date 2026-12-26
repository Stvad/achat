// @vitest-environment node
// Message notifications and the browser's subscription they need.
import {beforeEach, describe, expect, it, vi} from 'vitest'
import type * as MessagePush from '@/features/messagePush'

const SESSION = 'DEVICE1'
let subscription: {key: string} | null
let made: number
let mayAsk: boolean
let permission: NotificationPermission
let stored: Map<string, string>
/** What the homeserver has registered, key to endpoint. */
let server: Map<string, string>
let messages: typeof MessagePush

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
  subscribe: async (options: PushSubscriptionOptionsInit) => {
    expect(options).toEqual({userVisibleOnly: true, applicationServerKey: 'public'})
    subscription = {key: `key${++made}`}
    return asSubscription(subscription.key)
  },
}

/** As after closing and reopening the app: storage survives, everything in memory doesn't. */
const openApp = async () => {
  vi.resetModules()
  messages = await import('@/features/messagePush')
}

beforeEach(async () => {
  subscription = null
  made = 0
  mayAsk = true
  permission = 'default'
  stored = new Map()
  server = new Map()
  const registration = {pushManager}
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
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
  vi.stubGlobal('fetch', async () => Response.json({publicKey: 'public'}))
  await openApp()
})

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
    await messages.renewMessagePush(registrar)
    messages.declineMessagePush()
    await messages.renewMessagePush(registrar)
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
    await messages.renewMessagePush(registrar)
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

  it('says so when the person refuses permission', async () => {
    mayAsk = false
    await expect(messages.turnOnMessagePush(registrar)).rejects.toThrow('blocked')
    expect(server.size).toBe(0)
  })

  it('gets a new subscription at start when the server dropped the old one as dead', async () => {
    await messages.turnOnMessagePush(registrar)
    server.clear()
    await openApp()
    await messages.renewMessagePush(registrar)
    expect([...server.keys()]).toEqual(['key2'])
  })

  it('keeps the subscription when someone signed in again', async () => {
    await messages.turnOnMessagePush(registrar)
    server.clear()
    await openApp()
    await messages.renewMessagePush({...registrar, session: 'DEVICE2'})
    expect([...server.keys()]).toEqual(['key1'])
  })

  it('registers a subscription that vanished and came back different, and removes the old one', async () => {
    await messages.turnOnMessagePush(registrar)
    subscription = null
    await openApp()
    await messages.renewMessagePush(registrar)
    expect([...server.keys()]).toEqual(['key2'])
  })
})

it('tries again at start when a new subscription couldn’t be registered at once', async () => {
  await messages.turnOnMessagePush(registrar)
  subscription = null
  await openApp()
  const register = vi.fn(registrar.register).mockRejectedValueOnce(new Error('Too many requests'))
  await messages.renewMessagePush({...registrar, register})
  expect([...server.keys()]).toEqual(['key2'])
})

describe('what this browser can do', () => {
  const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)'
  const stateOn = async (browser: object, window: object = {PushManager: class {}, Notification: class {}}) => {
    vi.stubGlobal('window', window)
    vi.stubGlobal('navigator', {userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, serviceWorker: {}, ...browser})
    await openApp()
    return messages.messagePushState().kind
  }

  it('asks for the home screen on an iPhone, even though Safari has no push there', async () => {
    expect(await stateOn({userAgent: iPhone}, {})).toBe('needs-home-screen')
    expect(await stateOn({platform: 'MacIntel', userAgent: 'Macintosh'}, {}), 'how an iPad describes itself').toBe('needs-home-screen')
  })

  it('works once installed there, and is hidden where there is no push', async () => {
    expect(await stateOn({userAgent: iPhone, standalone: true})).toBe('off')
    expect(await stateOn({}, {})).toBe('unsupported')
  })
})

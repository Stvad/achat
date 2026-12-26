// @vitest-environment node
// Message notifications and the browser's subscription they need.
import {beforeEach, describe, expect, it, vi} from 'vitest'
import type * as MessagePush from '@/features/messagePush'
import type * as PushSubscriptions from '@/features/pushSubscription'

const SESSION = 'DEVICE1'
let subscription: {key: string} | null
let made: number
let mayAsk: boolean
let permission: NotificationPermission
let stored: Map<string, string>
/** What the homeserver has registered, key to endpoint. */
let server: Map<string, string>
let withContents: boolean | undefined
/** Stands for the window too. */
let page: EventTarget & {visibilityState: string}
let messages: typeof MessagePush
let exclusively: typeof PushSubscriptions.exclusively

const registrar = {
  session: SESSION,
  register: async ({endpoint, key, contents}: {endpoint: string; key: string; contents: boolean}) => {
    server.set(key, endpoint)
    withContents = contents
  },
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
  ;({exclusively} = await import('@/features/pushSubscription'))
}

beforeEach(async () => {
  subscription = null
  made = 0
  mayAsk = true
  permission = 'default'
  stored = new Map()
  server = new Map()
  withContents = undefined
  const registration = {pushManager}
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
  vi.stubGlobal('fetch', async () => Response.json({publicKey: 'public'}))
  await openApp()
})

/** Until what was begun is done, and what that led to. */
const settle = async () => { for (let i = 0; i < 3; i++) await exclusively(async () => {}) }
const startAndSettle = async (server = registrar) => {
  const stop = messages.keepMessagePushWorking(server)
  await settle()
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

  it('has the homeserver send who wrote what, unless the person wants none of it', async () => {
    const kept = new Map<string, unknown>()
    vi.stubGlobal('caches', {open: async () => ({put: async (path: string, response: Response) => void kept.set(path, await response.json())}), delete: async () => true})
    await messages.turnOnMessagePush(registrar)
    expect([messages.shownInNotifications(), withContents]).toEqual(['message', true])
    await messages.showInNotifications(registrar, 'nothing')
    expect([withContents, kept.get('/show')]).toEqual([false, {show: 'nothing'}])
    await openApp()
    await startAndSettle()
    expect([messages.shownInNotifications(), withContents], 'after a new start').toEqual(['nothing', false])
    await messages.showInNotifications(registrar, 'name')
    expect([withContents, kept.get('/show')]).toEqual([true, {show: 'name'}])
    await messages.turnOffMessagePush(registrar)
    await messages.turnOnMessagePush(registrar)
    expect(messages.shownInNotifications(), 'after turning them off and on').toBe('name')
    await messages.forgetNotifications()
    expect(messages.shownInNotifications(), 'for the next person').toBe('message')
  })

  // Other devices have reminders stop on one that the homeserver doesn't list (reminderPush.ts).
  it('stays registered while it registers anew, to get the text after an update or for another choice', async () => {
    vi.stubGlobal('caches', {open: async () => ({put: async () => {}})})
    await messages.turnOnMessagePush(registrar)
    const {registered} = JSON.parse(stored.get('achat.notifications')!)
    stored.set('achat.notifications', JSON.stringify({wanted: true, registered})) // as the version before the text left it
    const unregister = vi.fn(registrar.unregister)
    const seen: unknown[] = []
    const see = () => seen.push([[...server.keys()], messages.registeredKey(SESSION)])
    const slow = {...registrar, unregister, register: async (target: Parameters<typeof registrar.register>[0]) => {
      see()
      await registrar.register(target)
      see()
    }}
    await openApp()
    messages.subscribeToState(see)
    const stop = messages.keepMessagePushWorking(slow)
    await settle()
    expect(withContents).toBe(true)
    await messages.showInNotifications(slow, 'nothing')
    expect(withContents).toBe(false)
    see()
    stop()
    expect(seen.length).toBeGreaterThan(6)
    expect(new Set(seen.map(each => JSON.stringify(each)))).toEqual(new Set([JSON.stringify([['key1'], 'key1'])]))
    expect([unregister.mock.calls, made]).toEqual([[], 1])
  })

  it('takes down what says more than is wanted now, and leaves reminders', async () => {
    const closed: string[] = []
    const shown = ['!room:x', 'reminder:1'].map(tag => ({tag, close: () => closed.push(tag)}))
    vi.stubGlobal('navigator', {...navigator, serviceWorker: {...navigator.serviceWorker, getRegistration: async () => ({getNotifications: async () => shown})}})
    await messages.turnOnMessagePush(registrar)
    await messages.showInNotifications(registrar, 'name')
    expect(closed).toEqual(['!room:x'])
  })

  it('isn’t brought back by a choice made just before signing out', async () => {
    await messages.turnOnMessagePush(registrar)
    let finish = () => {}
    const cache = {put: async () => {}}
    const open = vi.fn(async () => cache).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(cache) }))
    vi.stubGlobal('caches', {open, delete: async () => true})
    const choosing = messages.showInNotifications(registrar, 'name')
    await messages.forgetNotifications()
    finish()
    await choosing
    expect([subscription, messages.messagePushState()]).toEqual([null, {kind: 'off', asked: false}])
  })

  it('shows less at once, even if the homeserver can’t be told', async () => {
    const kept = new Map<string, unknown>()
    vi.stubGlobal('caches', {open: async () => ({put: async (path: string, response: Response) => void kept.set(path, await response.json())})})
    await messages.turnOnMessagePush(registrar)
    const offline = {...registrar, register: async () => { throw new Error('offline') }}
    await expect(messages.showInNotifications(offline, 'nothing')).rejects.toThrow('offline')
    expect(kept.get('/show')).toEqual({show: 'nothing'})
    await openApp()
    await startAndSettle()
    expect(withContents, 'the next start tells it').toBe(false)
  })

  it('ends the subscription at sign-out even if the server never hears of it', async () => {
    const deleted: string[] = []
    vi.stubGlobal('caches', {delete: async (name: string) => deleted.push(name)})
    await messages.turnOnMessagePush(registrar)
    await messages.forgetNotifications()
    expect(subscription).toBeNull()
    expect(server.size, 'the server was not told').toBe(1)
    expect(new Set(deleted)).toEqual(new Set(['achat-room-names-v1']))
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
    expect(deleted, 'again, because that change may have saved something').toEqual(['achat-room-names-v1', 'achat-room-names-v1'])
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
    await startAndSettle()
    expect([...server.keys()]).toEqual(['key2'])
  })

  it('keeps the subscription when someone signed in again', async () => {
    await messages.turnOnMessagePush(registrar)
    server.clear()
    await openApp()
    await startAndSettle({...registrar, session: 'DEVICE2'})
    expect([...server.keys()]).toEqual(['key1'])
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
      await settle()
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

it('tries again at start when a new subscription couldn’t be registered at once', async () => {
  await messages.turnOnMessagePush(registrar)
  subscription = null
  await openApp()
  const register = vi.fn(registrar.register).mockRejectedValueOnce(new Error('Too many requests'))
  await startAndSettle({...registrar, register})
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

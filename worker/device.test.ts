// @vitest-environment node
// The app's side of the test (src/features/pushTestDevice.ts) talking to the real Worker code.
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {checkOnStart, currentState, turnOff, turnOn} from '@/features/pushTestDevice'
import {createTestDatabase} from './database.testing'
import {createPhone} from './decrypt.testing'
import worker from './index'
import {createVapidKey, vapidPublicKey} from './webpush'

const APP = 'https://achat.example'
const vapid = await createVapidKey()
const {keys} = await createPhone()

let database: ReturnType<typeof createTestDatabase>
let browser: {subscription: {endpoint: string; unsubscribe: () => Promise<boolean>} | null; made: number; mayAsk: boolean; online: boolean; messages: unknown[]}
let permission: NotificationPermission

const pushManager = {
  getSubscription: async () => browser.subscription,
  subscribe: async (options: PushSubscriptionOptionsInit) => {
    expect(options).toEqual({userVisibleOnly: true, applicationServerKey: vapidPublicKey(vapid)})
    if (permission !== 'granted') throw new DOMException('Not allowed', 'NotAllowedError')
    const endpoint = `https://web.push.apple.com/${++browser.made}`
    browser.subscription = {
      endpoint, unsubscribe: async () => { browser.subscription = null; return true }, toJSON: () => ({endpoint, keys}),
    } as typeof browser.subscription
    return browser.subscription
  },
}
const registration = {pushManager, active: {postMessage: (message: unknown) => browser.messages.push(message)}}

const useBrowser = (over: object = {}) => vi.stubGlobal('navigator', {
  userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5,
  serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration}, ...over,
})

beforeEach(() => {
  vi.useRealTimers()
  database = createTestDatabase()
  browser = {subscription: null, made: 0, mayAsk: true, online: true, messages: []}
  permission = 'default'
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value)})
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('Notification', {
    get permission() { return permission },
    requestPermission: async () => (permission = browser.mayAsk ? 'granted' : 'denied'),
  })
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (!browser.online) throw new TypeError('Failed to fetch')
    return worker.fetch(new Request(APP + path, {...init, headers: {...init.headers as object, origin: APP}}), {
      ASSETS: {fetch}, DB: database.db, VAPID_PRIVATE_KEY: JSON.stringify(vapid),
    })
  })
  useBrowser()
})

const devices = () => database.rows('SELECT label, endpoint, stopped_at IS NOT NULL AS stopped, dead_at IS NOT NULL AS dead FROM push_test_devices')
const losses = () => database.rows('SELECT kind FROM push_test_losses').map(row => row.kind)
const row = (endpoint: number, over = {}) => ({label: 'Phone', endpoint: `https://web.push.apple.com/${endpoint}`, stopped: 0, dead: 0, ...over})
const serverDropsIt = () => database.db.prepare('UPDATE push_test_devices SET dead_at = 1').run()

describe('turning it on and off', () => {
  it('subscribes, and starting the app again changes nothing', async () => {
    expect(await turnOn('Phone')).toEqual({kind: 'on', label: 'Phone', working: true})
    expect(await checkOnStart()).toEqual({kind: 'on', label: 'Phone', working: true})
    expect(devices()).toEqual([row(1)])
    expect(losses()).toEqual([])
    expect(browser.messages).toEqual(['send-push-reports'])
  })

  it('turns off, and on again as the same device', async () => {
    await turnOn('Phone')
    expect(await turnOff()).toEqual({kind: 'off'})
    expect(browser.subscription).toBeNull()
    expect(devices()).toEqual([row(1, {stopped: 1})])
    expect(await checkOnStart()).toEqual({kind: 'off'})
    await turnOn('Phone')
    expect(devices()).toEqual([row(2)])
    expect(losses()).toEqual([])
  })

  it('stays on if the server can’t be told, so this never looks like a loss', async () => {
    await turnOn('Phone')
    browser.online = false
    await expect(turnOff()).rejects.toThrow()
    expect(currentState()).toMatchObject({kind: 'on'})
    expect(browser.subscription).not.toBeNull()
  })

  it('says so when notifications are blocked or the server refuses', async () => {
    await expect(turnOn('x'.repeat(41))).rejects.toThrow(/valid device name/)
    browser.mayAsk = false
    await expect(turnOn('Phone')).rejects.toThrow(/blocked/)
    expect(currentState()).toEqual({kind: 'off'})
  })

  it('ends by itself after two weeks', async () => {
    await turnOn('Phone')
    vi.useFakeTimers({toFake: ['Date'], now: Date.now() + 14 * 24 * 60 * 60 * 1000 + 1})
    expect(await checkOnStart()).toEqual({kind: 'off'})
    expect(browser.subscription).toBeNull()
    expect(losses()).toEqual([])
    expect(browser.messages, 'reports kept while offline still go out').toEqual(['send-push-reports'])
  })
})

describe('starting the app after the subscription was lost', () => {
  it('records it and gets a new one', async () => {
    await turnOn('Phone')
    browser.subscription = null
    expect(await checkOnStart()).toEqual({kind: 'on', label: 'Phone', working: true})
    expect(losses()).toEqual(['missing'])
    expect(devices()).toEqual([row(2)])
  })

  it('records it even if a new one needs a tap, and that tap repairs it', async () => {
    await turnOn('Phone')
    browser.subscription = null
    permission = 'denied'
    expect(await checkOnStart()).toEqual({kind: 'on', label: 'Phone', working: false})
    expect(devices()).toEqual([row(1, {dead: 1})])
    expect(await turnOn('Phone')).toMatchObject({working: true})
    expect(losses()).toEqual(['missing'])
    expect(devices()).toEqual([row(2)])
  })

  it('replaces one the push service has dropped although the browser still has it', async () => {
    await turnOn('Phone')
    await serverDropsIt()
    expect(await checkOnStart()).toMatchObject({working: true})
    expect(devices()).toEqual([row(2)])
  })

  it('offline, leaves it for the next start', async () => {
    await turnOn('Phone')
    browser.subscription = null
    browser.online = false
    await expect(checkOnStart()).rejects.toThrow()
    browser.online = true
    await checkOnStart()
    expect(losses()).toEqual(['missing'])
  })
})

describe('what this browser can do', () => {
  const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)'

  it('asks for the home screen on an iPhone, even though Safari has no push there', () => {
    vi.stubGlobal('window', {})
    useBrowser({userAgent: iPhone})
    expect(currentState()).toEqual({kind: 'needs-home-screen'})
    useBrowser({platform: 'MacIntel', userAgent: 'Macintosh'}) // how an iPad describes itself
    expect(currentState()).toEqual({kind: 'needs-home-screen'})
  })

  it('works once installed there, and is hidden where there is no push', () => {
    useBrowser({userAgent: iPhone, standalone: true})
    expect(currentState()).toEqual({kind: 'off'})
    useBrowser()
    vi.stubGlobal('window', {})
    expect(currentState()).toEqual({kind: 'unsupported'})
  })
})

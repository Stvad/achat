// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type * as MessagePush from '@/features/messagePush'
import {fuzz, mostly} from '@/fuzz.testing'

// Turning notifications on and off, starting again, losing the subscription and signing out, while the
// network fails now and then. Whatever happened, once the network works and the app starts, what it
// says is true: "on" means that messages arrive, with as much in them as the person chose last, and
// after signing out nothing does.

const step = fc.record({
  act: fc.constantFrom('turnOn', 'turnOn', 'turnOn', 'turnOff', 'choose', 'choose', 'start', 'start', 'signOut', 'vanish', 'rejected', 'wait'),
  show: fc.constantFrom('message', 'name', 'nothing'),
  online: mostly,
  /** Whether it's over before the next step. */
  settles: mostly,
})

fuzz('what achat says about notifications is true', 60, fc.asyncProperty(fc.array(step, {maxLength: 16}), async steps => {
  let subscription: string | null = null
  let [made, session, online] = [0, 1, true]
  const stored = new Map<string, string>()
  /** Subscriptions that the push service gave up. The homeserver forgets those, and nothing brings them back. */
  const dead = new Set<string>()
  /** Keys that the homeserver pushes to, by sign-in, and whether with who wrote what. */
  const server = new Map<string, {of: number; contents: boolean}>()
  /** What the service worker reads. */
  const caches = new Map<string, Map<string, Response>>()
  let chosen: MessagePush.Shown = 'message'
  const ask = async <T>(act: () => T): Promise<T> => {
    await new Promise(resolve => setImmediate(resolve))
    if (!online) throw new TypeError('Failed to fetch')
    return act()
  }
  const asSubscription = (key: string) => ({
    unsubscribe: async () => { if (subscription === key) subscription = null; return true },
    toJSON: () => ({endpoint: `https://web.push.apple.com/${key}`, keys: {p256dh: key, auth: 'auth'}}),
  })
  const pushManager = {
    getSubscription: async () => subscription && asSubscription(subscription),
    subscribe: () => ask(() => asSubscription(subscription = `key${++made}`)),
  }
  const registration = {pushManager, getNotifications: async () => []}
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
  const page = Object.assign(new EventTarget(), {visibilityState: 'visible'})
  vi.stubGlobal('document', page)
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      const cache = caches.get(name) ?? new Map<string, Response>()
      caches.set(name, cache)
      return {put: async (path: string, response: Response) => void cache.set(path, response)}
    },
    delete: async (name: string) => caches.delete(name),
  })
  vi.stubGlobal('Notification', {permission: 'granted', requestPermission: async () => 'granted'})
  vi.stubGlobal('navigator', {
    userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, get onLine() { return online },
    serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration},
  })
  vi.stubGlobal('fetch', () => ask(() => Response.json({publicKey: 'public'})))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const settle = async () => { for (let i = 0; i < 25; i++) await new Promise(resolve => setImmediate(resolve)) }

  let app: typeof MessagePush
  let stop = () => {}
  const registrar = (mine: number) => {
    // Signing out ends the engine first, and with it every call that is still open.
    const call = <T>(act: () => T) => ask(() => {
      if (mine !== session) throw new Error('The engine was stopped.')
      return act()
    })
    return {
      session: `DEVICE${mine}`,
      register: ({key, contents}: {key: string; contents: boolean}) => call(() => void server.set(key, {of: mine, contents})),
      unregister: (key: string) => call(() => void server.delete(key)),
      isRegistered: (key: string) => call(() => server.get(key)?.of === mine),
    }
  }
  /** Storage survives, everything in memory doesn't. */
  const start = async () => {
    stop()
    await settle()
    vi.resetModules()
    app = await import('@/features/messagePush')
    stop = app.keepMessagePushWorking(registrar(session))
  }
  const works = () => subscription !== null && !dead.has(subscription) && server.get(subscription)?.of === session
  try {
    await start()
    for (const {act, show, online: isOnline, settles} of steps) {
      if (online !== isOnline) {
        online = isOnline
        if (online) page.dispatchEvent(new Event('online'))
      }
      if (act === 'turnOn') void app!.turnOnMessagePush(registrar(session)).catch(() => {})
      else if (act === 'turnOff') void app!.turnOffMessagePush(registrar(session)).catch(() => {})
      else if (act === 'start') await start()
      else if (act === 'choose') {
        if (app!.messagePushState().kind !== 'on') continue // it isn't offered
        chosen = show
        void app!.showInNotifications(registrar(session), show).catch(() => {})
      }
      else if (act === 'vanish') subscription = null
      else if (act === 'rejected') { if (subscription && server.delete(subscription)) dead.add(subscription) }
      else if (act === 'signOut') {
        // The server forgets the device if it hears about it. This one must be quiet either way.
        stop()
        stop = () => {}
        if (online) server.forEach(({of}, key) => of === session && server.delete(key))
        session++
        chosen = 'message'
        await app!.forgetNotifications(() => true)
        expect([subscription, app!.messagePushState()]).toEqual([null, {kind: 'off', asked: false}])
        await start()
      }
      if (settles) await settle()
    }
    await settle()
    online = true
    await start()
    await settle()
    const {kind} = app!.messagePushState()
    expect(['on', 'off']).toContain(kind)
    expect(works()).toBe(kind === 'on')
    if (kind === 'off') return
    expect(app!.registeredKey(`DEVICE${session}`)).toBe(subscription)
    expect(server.get(subscription!)!.contents).toBe(chosen !== 'nothing')
    expect(await caches.get('achat-room-names-v1')?.get('/show')?.json()).toEqual({show: chosen})
  } finally {
    stop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))

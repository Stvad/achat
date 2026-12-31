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
let withContents: boolean | undefined
/** What's on the screen, and the number on the app's icon. */
let shown: string[]
let badge: number | undefined
/** Stands for the window too. */
let page: EventTarget & {visibilityState: string}
let messages: typeof MessagePush
let test: typeof PushTest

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
  withContents = undefined
  shown = []
  badge = undefined
  /** The service worker, as far as it takes them down. */
  const postMessage = ({takeDown = []}: {takeDown?: {tag: string}[]}, [port]: MessagePort[] = []) => {
    shown = shown.filter(tag => !takeDown.some(one => one.tag === tag))
    port?.postMessage('done')
  }
  const registration = {pushManager, active: {postMessage}}
  vi.stubGlobal('keptForNotifications', {make: async () => ({put: async () => {}}), forget: async () => true})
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
    serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => ({...registration, getNotifications: async () => shown.map(tag => ({tag, close: () => { shown = shown.filter(other => other !== tag) }}))})},
    setAppBadge: async (count: number) => { badge = count },
  })
  vi.stubGlobal('fetch', async (path: string) => Response.json(path === '/push/key' ? {publicKey: 'public'} : {endsAt: Date.now() + 1e9}))
  await openApp()
})

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) }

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

  it('has the homeserver send who wrote what, unless the person wants none of it', async () => {
    const kept = new Map<string, unknown>()
    vi.stubGlobal('keptForNotifications', {make: async () => ({put: async (path: string, response: Response) => void kept.set(path, await response.json())}), forget: async () => true})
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
    await messages.forgetNotifications(() => true)
    expect(messages.shownInNotifications(), 'for the next person').toBe('message')
  })

  // Other devices have reminders stop on one that the homeserver doesn't list (reminderPush.ts).
  it('stays registered while it registers anew, to get the text after an update or for another choice', async () => {
    vi.stubGlobal('keptForNotifications', {make: async () => ({put: async () => {}})})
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
    await test.checkOnStart()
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
    vi.stubGlobal('keptForNotifications', {make: open, forget: async () => true})
    const choosing = messages.showInNotifications(registrar, 'name')
    await messages.forgetNotifications(() => true)
    finish()
    await choosing
    expect([subscription, messages.messagePushState()]).toEqual([null, {kind: 'off', asked: false}])
  })

  it('shows less at once, even if the homeserver can’t be told', async () => {
    const kept = new Map<string, unknown>()
    vi.stubGlobal('keptForNotifications', {make: async () => ({put: async (path: string, response: Response) => void kept.set(path, await response.json())})})
    await messages.turnOnMessagePush(registrar)
    const offline = {...registrar, register: async () => { throw new Error('offline') }}
    await expect(messages.showInNotifications(offline, 'nothing')).rejects.toThrow('offline')
    expect(kept.get('/show')).toEqual({show: 'nothing'})
    await openApp()
    await startAndSettle()
    expect(withContents, 'the next start tells it').toBe(false)
  })

  it.each(['waits for its turn', 'asks whether this device is known', 'gets a new subscription', 'keeps what may be shown', 'tells the homeserver'])('leaves nothing after signing out while the registration %s', async when => {
    await messages.turnOnMessagePush(registrar)
    await messages.showInNotifications(registrar, 'name')
    const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const at = async (step: string) => {
      if (step !== when) return
      reached.resolve()
      await goOn.promise
    }
    let isOut = false
    const late: string[] = []
    const note = (what: string) => { if (isOut) late.push(what) }
    vi.stubGlobal('keptForNotifications', {forget: async () => true, make: async () => ({put: async (_: string, answer: Response) => {
      note(await answer.text())
      await at('keeps what may be shown')
    }})})
    if (when === 'waits for its turn') void (await import('@/features/pushSubscription')).exclusively(() => at(when))
    if (when === 'gets a new subscription') subscription = null
    const subscribe = pushManager.subscribe
    pushManager.subscribe = async () => {
      await at('gets a new subscription')
      return subscribe()
    }
    const stop = messages.keepMessagePushWorking({...registrar, isRegistered: async () => {
      await at('asks whether this device is known')
      return true
    }, register: async () => {
      note('registered')
      await at('tells the homeserver')
    }})
    await reached.promise
    const forgotten = messages.forgetNotifications(() => true)
    isOut = true
    goOn.resolve()
    await forgotten
    stop()
    pushManager.subscribe = subscribe
    expect([late, stored.has('achat.notifications'), subscription]).toEqual([[], false, null])
  })

  it('takes down what says more than is wanted now also if the storage fails, and again what comes until it works', async () => {
    await messages.turnOnMessagePush(registrar)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const put = vi.fn(async () => {}).mockRejectedValueOnce(new Error('The browser gave up.'))
    vi.stubGlobal('keptForNotifications', {make: async () => ({put}), forget: async () => true})
    shown = ['!a:x', 'reminder:1']
    let left: string[] = []
    await messages.showInNotifications({...registrar, register: async about => {
      left = shown
      shown = [...shown, '!b:x'] // the service worker still went by the choice before
      return registrar.register(about)
    }}, 'nothing')
    expect([left, shown, withContents]).toEqual([['reminder:1'], ['reminder:1'], false])
  })

  it('tries again to keep a choice also if the homeserver can’t be told of it', async () => {
    await messages.turnOnMessagePush(registrar)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const put = vi.fn<(path: string) => Promise<void>>(async () => {}).mockRejectedValueOnce(new Error('The browser gave up.'))
    vi.stubGlobal('keptForNotifications', {make: async () => ({put}), forget: async () => true})
    await expect(messages.showInNotifications({...registrar, isRegistered: async () => { throw new Error('No connection') }}, 'nothing')).rejects.toThrow('No connection')
    expect(put.mock.calls.filter(([path]) => path === '/show')).toHaveLength(2)
  })

  it.each(['signs out', 'turns them off'])('tries no more to keep a choice once somebody %s', async what => {
    await messages.turnOnMessagePush(registrar)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const put = vi.fn(async () => {}).mockRejectedValue(new Error('The browser gave up.'))
    vi.stubGlobal('keptForNotifications', {make: async () => ({put}), forget: async () => true})
    const [asked, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<boolean>()]
    const choosing = messages.showInNotifications({...registrar, isRegistered: () => {
      asked.resolve()
      return answered.promise
    }}, 'name')
    await asked.promise
    const count = put.mock.calls.length
    const over = what === 'signs out' ? messages.forgetNotifications(() => true) : messages.turnOffMessagePush(registrar)
    if (what === 'turns them off') messages.declineMessagePush() // that one still waits for its turn
    answered.resolve(true)
    await Promise.all([choosing, over])
    expect(put.mock.calls.length).toBe(count)
  })

  it('leaves what’s there when any text will do again', async () => {
    await messages.turnOnMessagePush(registrar)
    shown = ['!a:x']
    await messages.showOnlyCertain(false)
    expect(shown).toEqual(['!a:x'])
  })

  it('says so if a choice can’t be kept, and takes down what’s there all the same', async () => {
    await messages.turnOnMessagePush(registrar)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('keptForNotifications', {make: async () => { throw new Error('The browser gave up.') }, forget: async () => true})
    for (const choose of [() => messages.showInNotifications(registrar, 'nothing'), () => messages.showOnlyCertain(true)]) {
      shown = ['!a:x']
      await expect(choose()).rejects.toThrow('gave up')
      expect(shown).toEqual([])
    }
    expect(withContents).toBe(false)
  })

  it('leaves nothing here after it was turned off, also if the browser can’t end the subscription', async () => {
    await messages.turnOnMessagePush(registrar)
    const forget = vi.fn(async () => true)
    vi.stubGlobal('keptForNotifications', {make: async () => ({put: async () => {}}), forget})
    shown = ['!a:x']
    vi.spyOn(pushManager, 'getSubscription').mockResolvedValue({...asSubscription('key1'), unsubscribe: async () => { throw new Error('No connection') }})
    await expect(messages.turnOffMessagePush(registrar)).rejects.toThrow('No connection')
    vi.restoreAllMocks()
    expect([shown, forget.mock.calls.length, server.size]).toEqual([[], 1, 0])
  })

  it('asks whether it’s still wanted before it empties what notifications need', async () => {
    const forget = vi.fn<(wanted: () => boolean) => Promise<boolean>>(async () => true)
    vi.stubGlobal('keptForNotifications', {make: async () => ({put: async () => {}}), forget})
    let isWanted = true
    await messages.forgetNotifications(() => isWanted)
    isWanted = false
    expect(forget.mock.calls.map(([wanted]) => wanted())).not.toContain(true)
  })

  it('leaves the next login’s choice alone when the homeserver answers late', async () => {
    await messages.turnOnMessagePush(registrar)
    const [asked, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const stop = messages.keepMessagePushWorking({...registrar, register: () => {
      asked.resolve()
      return answered.promise
    }})
    await asked.promise
    // This tab was frozen then. Another one finished signing out, and somebody signed in there and said no.
    let isWanted = true
    const forgotten = messages.forgetNotifications(() => isWanted)
    isWanted = false
    stored.set('achat.notifications', '{"wanted":false}')
    answered.resolve()
    await forgotten
    stop()
    expect(stored.get('achat.notifications')).toBe('{"wanted":false}')
  })

  it('isn’t turned on again by a choice that waited for its turn', async () => {
    await messages.turnOnMessagePush(registrar)
    const off = messages.turnOffMessagePush(registrar)
    const chosen = messages.showInNotifications(registrar, 'name')
    await Promise.all([off, chosen])
    expect([server.size, subscription]).toEqual([0, null])
  })

  it('ends the subscription at sign-out even if the server never hears of it', async () => {
    const forget = vi.fn(async () => {})
    vi.stubGlobal('keptForNotifications', {forget})
    await messages.turnOnMessagePush(registrar)
    await messages.forgetNotifications(() => true)
    expect(subscription).toBeNull()
    expect(server.size, 'the server was not told').toBe(1)
    expect(forget).toHaveBeenCalled()
    expect(messages.messagePushState(), 'the next account is asked again').toEqual({kind: 'off', asked: false})
    await startAndSettle()
    expect(made, 'and nothing comes back by itself').toBe(1)
  })

  it('ends the subscription at sign-out without waiting for storage that hangs', async () => {
    await messages.turnOnMessagePush(registrar)
    vi.stubGlobal('keptForNotifications', {forget: () => new Promise(() => {})})
    void messages.forgetNotifications(() => true)
    await vi.waitFor(() => expect(subscription).toBeNull())
  })

  it('clears local data at sign-out without waiting for a change that hangs', async () => {
    const forget = vi.fn(async () => {})
    vi.stubGlobal('keptForNotifications', {forget})
    let finish = () => {}
    const slow = {...registrar, register: () => new Promise<void>(resolve => { finish = resolve })}
    const turningOn = messages.turnOnMessagePush(slow)
    await vi.waitFor(() => expect(made).toBe(1))
    const forgetting = messages.forgetNotifications(() => true)
    await vi.waitFor(() => expect(forget).toHaveBeenCalledOnce())
    finish()
    await Promise.all([turningOn, forgetting])
    expect(forget, 'again, because that change may have saved something').toHaveBeenCalledTimes(2)
    expect(subscription).toBeNull()
    expect(messages.messagePushState()).toEqual({kind: 'off', asked: false})
  })

  it('leaves no notification and no number when turned off', async () => {
    await messages.turnOnMessagePush(registrar)
    shown = ['!a:x room', 'reminder:1']
    badge = 3
    await messages.turnOffMessagePush(registrar)
    expect([shown, badge]).toEqual([['reminder:1'], 0])
  })

  it('takes down at sign-out also what was shown until the service worker could see that nothing may be', async () => {
    await messages.turnOnMessagePush(registrar)
    const deletions: Promise<void>[] = []
    vi.stubGlobal('keptForNotifications', {forget: () => {
      deletions.push(new Promise(resolve => setTimeout(resolve)).then(() => { shown = ['!a:x room'] }))
      return deletions.at(-1)
    }})
    await messages.forgetNotifications(() => true)
    await Promise.all(deletions)
    expect(shown).toEqual([])
  })

  // Freezing can come at any point, so this one stops at each in turn.
  it.each(['idle', 'busy'])('leaves the next login its notifications, whenever the %s tab in which someone signed out was frozen', async how => {
    let frozenAfter = 0
    for (let steps = 0; steps < 12; steps++) {
      await openApp()
      ;[stored, server, subscription, shown, badge] = [new Map(), new Map(), null, [], undefined]
      await messages.turnOnMessagePush(registrar)
      const old = messages
      let left = steps
      const {promise: awake, resolve: wake} = Promise.withResolvers<void>()
      /** What the browser does for the old tab. */
      const slowly = async <T>(act: () => T): Promise<T> => {
        if (left-- <= 0) await awake
        return act()
      }
      const [browser, storage] = [navigator, (globalThis as unknown as {keptForNotifications: object}).keptForNotifications]
      const {getRegistration} = browser.serviceWorker
      vi.stubGlobal('keptForNotifications', {...storage, forget: () => slowly(() => true)})
      vi.stubGlobal('navigator', {...browser, serviceWorker: {...browser.serviceWorker, getRegistration: () => slowly(() => getRegistration.call(browser.serviceWorker))}})
      // A change that ends with the engine. What's behind it waits.
      if (how === 'busy') void old.turnOnMessagePush({...registrar, register: async () => { await awake; throw new Error('The engine was stopped.') }}).catch(() => {})
      await settle()
      let isWanted = true
      let isOver = false
      const forgotten = old.forgetNotifications(() => isWanted).finally(() => { isOver = true })
      await settle()
      if (isOver) break
      frozenAfter++
      vi.stubGlobal('navigator', browser)
      vi.stubGlobal('keptForNotifications', storage)
      // Another tab finishes erasing, and someone signs in there.
      isWanted = false
      await openApp()
      await messages.forgetNotifications(() => true)
      await messages.turnOnMessagePush({...registrar, session: 'DEVICE2'})
      shown = ['!a:x room']
      badge = 1
      const {key} = subscription!
      wake()
      await forgotten
      await openApp()
      expect([subscription, messages.messagePushState(), messages.registeredKey('DEVICE2'), stored.get('achat.push-users'), shown, badge], `frozen after ${steps}`).toEqual([{key}, {kind: 'on'}, key, '["messages"]', ['!a:x room'], 1])
    }
    expect(frozenAfter).toBeGreaterThan(3)
  })

  it('does everything else at sign-out when one thing fails', async () => {
    await messages.turnOnMessagePush(registrar)
    shown = ['!a:x room']
    vi.stubGlobal('keptForNotifications', {forget: async () => { throw new Error('storage failed') }})
    vi.stubGlobal('navigator', {...navigator, setAppBadge: async () => { throw new Error('no badge') }})
    await messages.forgetNotifications(() => true).catch(() => {})
    expect([shown, subscription]).toEqual([[], null])
  })

  it('leaves the delivery test its subscription at sign-out', async () => {
    vi.stubGlobal('keptForNotifications', {forget: async () => true})
    await messages.turnOnMessagePush(registrar)
    await test.turnOn('Phone')
    await messages.forgetNotifications(() => true)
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
    expect(messages.registeredKey(SESSION), 'which reminders go by').toBe('key2')
  })

  it('still says that it’s on when the homeserver couldn’t be told to stop, and stops at the next try', async () => {
    await messages.turnOnMessagePush(registrar)
    const offline = {...registrar, unregister: async () => { throw new Error('offline') }}
    await expect(messages.turnOffMessagePush(offline)).rejects.toThrow('offline')
    expect([messages.messagePushState(), server.size]).toEqual([{kind: 'on'}, 1])
    await messages.turnOffMessagePush(registrar)
    expect([messages.messagePushState(), server.size]).toEqual([{kind: 'off', asked: true}, 0])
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

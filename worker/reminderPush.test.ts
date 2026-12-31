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
const [LIST, ME] = ['list', '@me:x']
const achat = (pushkey: string) => ({app_id: 'dev.achat.web', pushkey})
const planned = (...reminders: ReturnType<typeof reminder>[]) => ({id: LIST, revision: 1, reminders})
const reminder = (id: string, at = NOW + 1) => ({id, at, roomId: '!r:x', eventId: '$e', roomName: 'Dinner', senderName: 'Bea', text: 'hello', trustIssue: null})
let told: {path: string; body: Record<string, unknown>}[]
let online: boolean
/** Push keys of the devices that the Worker wakes for this list. */
let woken: string[]
/** The homeserver's list of all of this person's pushers. Null when it doesn't answer. */
let pushers: {app_id: string; pushkey: string}[] | null
let stored: Map<string, string>
let cached: Map<string, string>
let shown: string[]
/** Those whose notification is only still there because it couldn't be closed yet. */
let leaving: string[]
let clearReadNotifications: typeof MessagePush.clearReadNotifications
let sync: (planned: ReminderPush.PlannedReminders | null, now?: () => number) => Promise<void>
let forgetReminderPushes: typeof ReminderPush.forgetReminderPushes

/** Goes up when somebody signs out. */
let login = 0
/** Whoever has a place from before that can't write in the next one, as in public/sw/kept.js. `act` can take its time. */
const placeOf = (mine: number, act = async <T>(does: () => T): Promise<T> => does()) => ({
  match: (path: string) => act(() => (cached.has(path) ? new Response(cached.get(path)) : undefined)),
  put: async (path: string, response: Response) => {
    const text = await response.text()
    await act(() => {
      if (mine !== login) throw new Error('Somebody has signed out.')
      cached.set(path, text)
    })
  },
})
/** What the service worker finds, by path (public/sw/kept.js). */
const left = () => Object.fromEntries([...cached].filter(([path, text]) => text !== '{}' && path !== '/me').map(([path, text]) => [path, JSON.parse(text) as object]))

/** As after closing and reopening the app: what's stored survives. */
const openApp = async () => {
  vi.resetModules()
  ;({clearReadNotifications} = await import('@/features/messagePush'))
  const {engine} = fakeEngine({push: {webPushers: async () => {
    if (pushers === 'never' as never) return new Promise(() => {})
    if (!pushers) throw new Error('The homeserver didn’t answer')
    return pushers
  }}})
  const homeserver = createNotifications({engine, deviceId: SESSION} as ChatCore, async () => true)
  const reminderPush = await import('@/features/reminderPush')
  forgetReminderPushes = reminderPush.forgetReminderPushes
  sync = (planned, now = () => NOW) => reminderPush.syncReminderPushes(planned, homeserver, ME, now)
}

beforeEach(async () => {
  told = []
  online = true
  woken = []
  pushers = [achat('own-key')]
  stored = new Map([['achat.notifications', ON]])
  shown = []
  leaving = []
  const registration = {
    pushManager: {getSubscription: async () => ({toJSON: () => SUBSCRIPTION})},
    getNotifications: async () => shown.map(tag => ({tag, data: {isLeaving: leaving.includes(tag)}, close: () => { shown = shown.filter(other => other !== tag) }})),
  }
  vi.stubGlobal('localStorage', {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})
  vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  vi.stubGlobal('Notification', {permission: 'granted'})
  vi.stubGlobal('caches', {delete: async () => true})
  cached = new Map([['/me', JSON.stringify({id: ME})], ['/rooms', '{}']])
  vi.stubGlobal('keptForNotifications', {make: async () => placeOf(login), open: async () => placeOf(login)})
  vi.stubGlobal('navigator', {userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, serviceWorker: {ready: Promise.resolve(registration), getRegistration: async () => registration}})
  vi.stubGlobal('fetch', async (path: string, {body}: {body: string}) => {
    if (!online) throw new TypeError('Failed to fetch')
    told.push({path, body: JSON.parse(body)})
    return path.endsWith('/sync') ? Response.json({devices: woken}) : new Response(null, {status: 204})
  })
  await openApp()
})

it('tells the server when, and keeps what it’s about on this device', async () => {
  await sync(planned(reminder('one')))
  expect(told).toEqual([{path: '/push/reminders/sync', body: {list: LIST, revision: 1, reminders: [{id: 'one', at: NOW + 1}], subscription: SUBSCRIPTION}}])
  expect(left()).toEqual({'/reminders': {one: {roomId: '!r:x', eventId: '$e', roomName: 'Dinner'}}})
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

it('ends them at the next start if the server couldn’t be told when someone else signed in', async () => {
  await sync(planned(reminder('one')))
  online = false
  await expect(sync(null)).rejects.toThrow('Failed to fetch')
  online = true
  await openApp()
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
  shown = ['reminder:one', 'reminder:two']
  leaving = ['reminder:one']
  await sync(planned(reminder('one', 1), reminder('two', 1)))
  expect(shown, 'one that says nothing any more').toEqual(['reminder:two'])
  leaving = []
  shown = ['reminder:one', '!r:x']
  await clearReadNotifications([{id: '!r:x', unread: 0, unreadInRoom: 0, unreadReactions: [], threads: []}], async () => true)
  expect(shown, 'reading the room isn’t dealing with the reminder').toEqual(['reminder:one'])
})

it('leaves nothing behind when signing out, even offline', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await sync(planned(reminder('one')))
  shown = ['reminder:one']
  online = false
  await forgetReminderPushes(() => true)
  expect([[...stored.keys()], left(), shown]).toEqual([['achat.notifications'], {}, []])
  online = true
  await sync(planned(reminder('one')))
  await forgetReminderPushes(() => true)
  expect(told.at(-1)).toEqual({path: '/push/reminders/forget', body: {list: LIST, endpoint: SUBSCRIPTION.endpoint}})
})

it('tells the server at sign-out right away, whatever still waits for its turn', async () => {
  await sync(planned(reminder('one')))
  told = []
  void (await import('@/features/pushSubscription')).exclusively(() => new Promise(() => {}))
  void forgetReminderPushes(() => true)
  await vi.waitFor(() => expect(told.map(({path}) => path)).toEqual(['/push/reminders/forget']))
})

it('also ends what a change still running told the server while signing out', async () => {
  const [send, sent] = [fetch, Promise.withResolvers<void>()]
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path.endsWith('/sync')) await sent.promise
    return send(path, init)
  })
  const saving = sync(planned(reminder('one')))
  await vi.waitFor(() => expect(stored.has('achat.reminder-push')).toBe(true))
  const forgotten = forgetReminderPushes(() => true)
  await vi.waitFor(() => expect(told).toHaveLength(1))
  sent.resolve()
  await Promise.all([forgotten, saving])
  expect(told.map(({path}) => path)).toEqual(['/push/reminders/forget', '/push/reminders/sync', '/push/reminders/forget'])
  expect([stored.has('achat.reminder-push'), left()]).toEqual([false, {}])
})

it.each(['the same person', 'someone else'])('leaves the next login of %s its reminders, although the tab in which someone signed out was frozen', async who => {
  await sync(planned(reminder('one')))
  const {promise: awake, resolve: wake} = Promise.withResolvers<void>()
  const [storage, browser] = [caches, navigator]
  vi.stubGlobal('caches', {...storage, delete: () => awake})
  vi.stubGlobal('navigator', {...browser, serviceWorker: {getRegistration: () => awake.then(() => browser.serviceWorker.getRegistration())}})
  let isWanted = true
  void (await import('@/features/pushSubscription')).exclusively(() => awake) // so telling the server has to wait
  const forgotten = forgetReminderPushes(() => isWanted)
  vi.stubGlobal('caches', storage)
  vi.stubGlobal('navigator', browser)
  // Another tab finishes erasing, and someone signs in there.
  isWanted = false
  await openApp()
  await forgetReminderPushes(() => true)
  const next = {...planned(reminder('two')), id: who === 'someone else' ? 'their list' : LIST}
  await sync(next)
  const kept = [...stored]
  told = []
  shown = ['reminder:two']
  wake()
  await forgotten
  expect([[...stored], Object.keys(left()), shown]).toEqual([kept, ['/reminders'], ['reminder:two']])
  // The server still has those of the one who signed out, if they aren't the ones of now.
  expect(told.map(({body}) => body.list)).toEqual(who === 'someone else' ? [LIST] : [])
})

it.each(['nobody', 'someone else'])('a change that was still running when the tab was frozen does nothing more on waking, with %s signed in by then', async who => {
  let frozen = 0
  for (let steps = 0, isOver = false; !isOver; steps++) {
    ;[stored, cached, told, shown] = [new Map([['achat.notifications', ON]]), new Map([['/me', JSON.stringify({id: ME})], ['/rooms', '{"!r:x": {}}']]), [], []]
    await openApp()
    await sync({...planned(reminder('old')), id: 'an older list'})
    const {promise: awake, resolve: wake} = Promise.withResolvers<void>()
    let left = steps
    const slowly = async <T>(act: () => T): Promise<T> => {
      if (left-- <= 0) await awake
      return act()
    }
    const [browser, server] = [navigator, fetch]
    const {keptForNotifications: storage} = globalThis as unknown as {keptForNotifications: object}
    const open = () => slowly(() => placeOf(login, slowly))
    vi.stubGlobal('keptForNotifications', {make: open, open})
    vi.stubGlobal('navigator', {...browser, serviceWorker: {...browser.serviceWorker, getRegistration: () => slowly(() => browser.serviceWorker.getRegistration())}})
    vi.stubGlobal('fetch', (...given: Parameters<typeof fetch>) => slowly(() => server(...given)))
    const saving = sync(planned(reminder('one'))).then(() => { isOver = true })
    for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve))
    if (isOver) break
    vi.stubGlobal('keptForNotifications', storage)
    vi.stubGlobal('navigator', browser)
    const forgotten = forgetReminderPushes(() => false)
    vi.stubGlobal('fetch', server)
    // In another tab.
    login++
    await openApp()
    await forgetReminderPushes(() => true)
    if (who === 'someone else') await sync({...planned(reminder('two')), id: 'their list'})
    shown = ['reminder:two']
    const now = () => [[...stored], [...cached], shown]
    const kept = JSON.stringify(now())
    wake()
    await Promise.all([saving, forgotten])
    expect(JSON.stringify(now()), `frozen after ${steps}`).toBe(kept)
    expect(told.filter(({path, body}) => path.endsWith('/forget') && body.list === 'their list')).toEqual([])
    isOver = false
    expect(steps).toBeLessThan(12)
    frozen++
  }
  expect(frozen).toBeGreaterThan(3)
})

it('saves and tells nothing more when someone signs out while the homeserver is asked for the other devices', async () => {
  stored.set('achat.notifications', OFF)
  const {promise, resolve: answer} = Promise.withResolvers<typeof pushers>()
  pushers = promise as never
  const saving = sync(planned(reminder('one')))
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve))
  await forgetReminderPushes(() => true)
  answer([achat('phone-key')])
  await saving
  expect([[...stored.keys()], told]).toEqual([['achat.notifications'], []])
})

it('leaves the next login’s list when the last one’s other devices turn out to be gone', async () => {
  stored.set('achat.notifications', OFF)
  stored.set('achat.reminder-push-list', LIST)
  const {promise, resolve: answer} = Promise.withResolvers<typeof pushers>()
  pushers = promise as never
  const saving = sync(planned(reminder('one')))
  await vi.waitFor(() => expect(told).toHaveLength(1))
  await forgetReminderPushes(() => true)
  stored.set('achat.reminder-push-list', 'their list') // in another tab
  answer([])
  await saving
  expect(stored.get('achat.reminder-push-list')).toBe('their list')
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
  await expect(sync(planned(reminder('one')))).rejects.toThrow('doesn’t list this device')
  expect(paths(), 'the times it still tells').toEqual([['sync', SUBSCRIPTION], ['sync', SUBSCRIPTION]])
})

it('doesn’t need the homeserver while this is the only device to wake', async () => {
  woken = ['own-key']
  pushers = null
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', SUBSCRIPTION]])
})

it('goes on with the next change when the homeserver never answers', async () => {
  vi.useFakeTimers()
  try {
    woken = ['own-key', 'phone-key']
    const answers = pushers
    pushers = 'never' as never
    const first = sync(planned(reminder('one'))).catch((error: Error) => error.message)
    const second = sync(planned())
    await vi.waitFor(() => expect(told).toHaveLength(1))
    pushers = answers
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await first).toMatch('in time')
    await second
    expect(paths().map(([path]) => path)).toEqual(['sync', 'sync', 'forget'])
  } finally {
    vi.useRealTimers()
  }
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
  pushers = [achat('phone-key')]
  woken = ['phone-key']
  // The second is Safari on an iPhone, where achat isn't on the home screen.
  for (const serviceWorker of [undefined, {getRegistration: async () => ({})}]) {
    vi.stubGlobal('navigator', {userAgent: 'iPhone', platform: 'iPhone', maxTouchPoints: 5, serviceWorker})
    await sync(planned(reminder('one')))
  }
  expect(paths()).toEqual([['sync', null], ['sync', null]])
})

it('knows of the other devices even if it was one of them until now', async () => {
  woken = ['own-key', 'phone-key']
  pushers = [achat('own-key'), achat('phone-key')]
  await sync(planned(reminder('one')))
  // Its own notifications are turned off, and the phone is signed out, before it says anything again.
  stored.set('achat.notifications', OFF)
  await openApp()
  told = []
  woken = ['phone-key']
  pushers = []
  await sync(planned(reminder('one')))
  expect(told.map(({body}) => body.endpoint ?? body.key ?? null)).toEqual([SUBSCRIPTION.endpoint, null, 'phone-key'])
})

it('goes on telling the server about a phone that the server hears of only later', async () => {
  stored.set('achat.notifications', OFF)
  pushers = [achat('phone-key')]
  await sync(planned(reminder('one')))
  woken = ['phone-key']
  pushers = []
  await sync(planned(reminder('one')))
  expect(paths()).toEqual([['sync', null], ['sync', null], ['forget', 'phone-key']])
})

it('doesn’t take itself for another device where notifications are blocked by now', async () => {
  vi.stubGlobal('Notification', {permission: 'denied'})
  await sync(planned(reminder('one')))
  expect(told).toEqual([])
})

it('asks again who is to be woken when the list is another', async () => {
  stored.set('achat.notifications', OFF)
  pushers = [achat('phone-key')]
  await sync(planned(reminder('one')))
  told = []
  pushers = []
  await sync({...planned(reminder('one')), id: 'other list'})
  expect(told).toEqual([])
})

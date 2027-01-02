import {IDBFactory} from 'fake-indexeddb'
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import * as texts from '@/features/extensions/texts'
import {answer, asked} from './ask.testing'
import {WAIT_MS} from './connection'
import {signingKeys} from '@/engine/status.testing'

// The signed-in app with its real features, but without an engine: what goes on while nobody opens
// Settings, and what Settings shows.

const chat = vi.hoisted(() => ({
  listeners: new Set<() => void>(), count: 0, settled: true, live: true, textsAreKept: true, rooms: [] as {id: string; name: string; unread: number; personId?: string}[], threads: {} as Record<string, number>,
  /** Messages of which nobody can say yet that they were read. */
  unproven: new Set<string>(),
}))
/** Whether those about reactions are on for the account, and what was asked of them. */
const reactions = vi.hoisted(() => ({
  isOn: null as boolean | null, isBlocked: false, isSettled: true, asked: [] as string[], isFailing: false,
  become: (what: string, isOn: boolean | null) => {
    reactions.asked.push(what)
    if (reactions.isFailing) throw new Error('no connection')
    reactions.isOn = reactions.isBlocked ? null : isOn
    chat.count++
    chat.listeners.forEach(listener => listener())
  },
}))
vi.mock('@/chat/engineChat', () => ({
  createEngineChat: () => ({
    subscribe: (listener: () => void) => (chat.listeners.add(listener), () => chat.listeners.delete(listener)),
    version: () => chat.count, ready: () => chat.rooms.length > 0, live: () => chat.live, rooms: () => chat.rooms, dispose: () => {},
    room: () => null, threads: {in: () => ({messages: () => []}), settled: () => chat.settled, news: (roomId: string) => (roomId === '!a:x' ? Object.entries(chat.threads).map(([threadId, notifying]) => ({threadId, notifying})) : [])},
    drafts: {...createDevice().reopen(), texts: {areKept: () => chat.textsAreKept, subscribe: () => () => {}}}, ownExtensions: {list: () => null}, arrivals: {watch: () => () => {}},
    reading: {sharing: () => ({reading: true, typing: true})}, people: {me: '@me:x'},
    notifications: {
      session: 'D1', unregister: async (key: string) => void registered.delete(key), isRegistered: async (key: string) => registered.has(key),
      register: async ({key}: {key: string}) => void registered.add(key), registeredKeys: async () => [...registered],
      areRead: async ({eventIds}: {eventIds: readonly string[]}) => eventIds.length > 0 && !eventIds.some(id => chat.unproven.has(id)),
    },
    reactionNotifications: {
      isSettled: () => reactions.isSettled, isOn: () => reactions.isOn, isBlocked: () => reactions.isBlocked,
      keep: async () => reactions.become('keep', reactions.isOn ?? true), leave: async () => reactions.become('leave', null), set: async (on: boolean) => reactions.become(`${on}`, on),
    },
  }),
}))
/** Says how syncing goes, as each engine that was started would. */
const account = vi.hoisted(() => ({signedIn: true, wasSignedOut: true, backedUp: true, others: [] as {account_id: string; user_id: string}[], logout: async (): Promise<null> => null}))
const engines = vi.hoisted(() => [] as {ended: boolean; ending: Promise<void>; sync: Set<(state: string) => void>; tell: Set<(event: object) => void>; crash?: (message: string) => void}[])
/** Another tab wants its place. */
const takeOver = vi.hoisted(() => ({now: () => {}}))
/** What the engine says when it's asked who is signed in, if it can't start. */
const broken = vi.hoisted(() => ({reason: null as string | null}))
vi.mock('@/engine/engine', () => ({
  startEngine: () => {
    const own: (typeof engines)[number] = {ended: false, ending: Promise.resolve(), sync: new Set(), tell: new Set()}
    engines.push(own)
    return {hasUndelivered: () => delivering.isOne, onCrash: (listener: (message: string) => void) => { own.crash = listener }, onLoaded: () => {}, onEvent: (listener: (event: object) => void) => (own.tell.add(listener), () => own.tell.delete(listener)), stop: () => { own.ended = true; return own.ending },
      onSyncState: (listener: (state: string) => void) => (own.sync.add(listener), () => own.sync.delete(listener)), rpc: {
      session: {logout: () => account.logout(), removeAccount: async () => null, restore: async () => {
        if (!broken.reason) return account.signedIn ? {user_id: '@me:x', device_id: 'D1'} : null
        own.crash!(broken.reason) // as the real one: it says so, and the call fails too
        throw new Error(broken.reason)
      }, listAccounts: async () => [...(account.wasSignedOut ? [{user_id: '@me:x', needs_reauth: true}] : []), ...account.others]},
      encryption: {
        status: async () => ({verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true}),
        signOutSafety: async () => ({encryption: {recovery: 'enabled', verification: 'verified', backup_unlocked: true}, backup_uploaded: account.backedUp, has_encrypted_rooms: true}),
      },
    }}
  },
}))
// Texts that are there in one test and must not be in another.
const FILE_IS_LOST = 'won’t get there'
const UNSENT_IS_LOST = 'haven’t sent is deleted too'
const SOME_MAY_BE_LEFT = 'may still be on this device'
/** Only the page for signing in does. */
const asksForServer = () => page.textContent!.includes('Server')
const extensions = vi.hoisted(() => ({haveRun: false}))
const delivering = vi.hoisted(() => ({isOne: false}))
vi.mock('./extensions/running', async original => ({...await original<object>(), hasRunExtensions: () => extensions.haveRun}))
vi.mock('@/engine/soleTab', () => ({isTabFree: async () => true, claimTab: async (onTaken: () => void) => {
  takeOver.now = onTaken
  return {isHeld: async () => true, release: () => {}}
}}))
vi.mock('./RoomList', () => ({RoomList: () => null}))
vi.mock('./RecoveryBanner', () => ({RecoveryBanner: () => null}))
vi.mock('./OldVersionBanner', () => ({OldVersionBanner: () => null}))

/** What the homeserver has registered. */
const registered = new Set<string>()
let page: HTMLElement
let root: Root
let subscription: object | null
let permission: NotificationPermission
/** The browser gives out a subscription only after a tap, whatever the permission says. */
let needsTap: boolean
let names: string | null
/** What the notification test told the server. */
let testReports: string[]
let shown: {tag: string; data: object; close(): void}[]
/** Each is about one message, which is called like the notification here. */
const notices = (tags: readonly string[], close: (tag: string) => void) => tags.map(tag => ({tag, data: {arrived: tag, ids: [tag]}, close: () => close(tag)}))

const useBrowser = (over: object = {}) => vi.stubGlobal('navigator', {
  userAgent: 'Android', platform: 'Linux', maxTouchPoints: 5, onLine: true, setAppBadge: async () => {}, storage: {},
  serviceWorker: {
    ready: Promise.resolve({pushManager, active: {postMessage: () => {}}}),
    getRegistration: async () => ({getNotifications: async () => shown}),
    addEventListener: () => {}, removeEventListener: () => {},
  }, ...over,
})
const pushManager = {
  getSubscription: async () => subscription,
  subscribe: async () => {
    if (permission !== 'granted' || needsTap) throw new DOMException('Not allowed', 'NotAllowedError')
    return subscription = {toJSON: () => ({endpoint: 'https://push.example/1', keys: {p256dh: 'key1', auth: 'auth'}}), unsubscribe: async () => (subscription = null, true)}
  },
}
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve)) })
const changeRooms = (rooms: typeof chat.rooms) => act(async () => {
  chat.rooms = rooms
  chat.count++
  chat.listeners.forEach(listener => listener())
})
/** `before` happens once achat's code is there, and before anything is drawn. */
const open = async (hash = '', before = () => {}) => {
  location.hash = hash
  vi.resetModules() // As after closing the app: storage survives, what's in memory doesn't.
  const {App} = await import('./App')
  dispatchEvent(new Event('wheel')) // somebody is there from the beginning
  before()
  await act(async () => root.render(<App callback={null} />))
  await vi.waitFor(async () => {
    await settle()
    expect(page.querySelector('.shell')).not.toBeNull()
  })
}
/** As a person does: what has just come can't be pressed yet (settled.tsx). */
const press = async (name: string) => {
  await vi.waitFor(() => expect(page.querySelector('[data-settling]')).toBeNull())
  await act(async () => [...page.querySelectorAll('button')].find(button => button.textContent === name)!.click())
}
const banners = () => [...page.querySelectorAll('.banner > span:first-child')].map(({textContent}) => textContent)
const headings = () => [...page.querySelectorAll('h3')].map(({textContent}) => textContent)
const section = (title: string) => page.querySelector(`[aria-label="${title}"]`)?.textContent

const wantNotifications = () => localStorage.setItem('achat.notifications', '{"wanted":true}')
const takePartInTest = () => localStorage.setItem('achat.push-test', JSON.stringify({deviceId: 'd1', running: {label: 'Phone', endsAt: Date.now() + 1e9}}))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  localStorage.clear()
  registered.clear()
  chat.listeners.clear()
  Object.assign(reactions, {isOn: null, isBlocked: false, isSettled: true, asked: [], isFailing: false})
  chat.settled = true
  chat.live = true
  chat.threads = {}
  chat.unproven.clear()
  chat.rooms = [{id: '!a:x', name: 'Dinner', unread: 1}, {id: '!b:x', name: 'Work', personId: '@w:x', unread: 0}]
  ;[subscription, permission, needsTap, names, testReports, shown] = [null, 'granted', false, null, [], []]
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {get permission() { return permission }, requestPermission: async () => permission, prototype: {renotify: false}})
  vi.stubGlobal('keptForNotifications', {forget: async () => { names = null; return true }, open: async () => ({match: async () => undefined}), make: async () => ({match: async () => undefined, put: async (path: string, response: Response) => { if (path === '/rooms') names = await response.text() }})})
  vi.stubGlobal('caches', {delete: async () => true, has: async () => false, open: async () => ({match: async () => undefined})})
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.startsWith('/push/test/')) testReports.push(path.slice('/push/test/'.length))
    return Response.json({publicKey: 'public', endsAt: Date.now() + 1e9})
  })
  useBrowser()
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('after achat was stopped while extensions ran', () => {
  const [OPEN, NOTE, OWN] = ['achat.extensions-open', 'achat.extensions-running', 'achat.extension own @me:x']
  const start = async () => {
    vi.resetModules()
    const {App} = await import('./App')
    await act(async () => root.render(<App callback={null} />))
    await settle()
    return page.querySelector('.shell') ? 'started' : [page.querySelector('.gate a')?.getAttribute('href'), page.querySelector('.gate button')?.textContent]
  }
  const again = async () => {
    await act(async () => root.unmount())
    root = createRoot(page)
    return start()
  }
  const kept = () => localStorage.setItem(OWN, JSON.stringify({device: 'a', extensions: [], code: {hash: '/extension/a/hash.js'}}))

  it('asks before it starts any again, once', async () => {
    kept()
    localStorage.setItem(OPEN, '1')
    expect(await start()).toEqual(['/?safe', 'Start as usual'])
    await press('Start as usual')
    await settle()
    expect(page.querySelector('.shell')).not.toBeNull()
    expect(await again()).toBe('started')
  })

  it('doesn’t ask where there are none, or where it’s known which one got it stuck', async () => {
    localStorage.setItem(OPEN, '1')
    expect(await start()).toBe('started')
    kept()
    localStorage.setItem(OPEN, '1')
    localStorage.setItem(NOTE, JSON.stringify({running: ['own one'], started: []}))
    expect(await again()).toBe('started')
  })
})

describe('notifications about reactions', () => {
  const box = () => page.querySelector<HTMLInputElement>('.reaction-notifications input')
  const SETTINGS = '#/screen/settings'

  it('are set up where this device has notifications on, and only there', async () => {
    await open(SETTINGS)
    expect([reactions.asked, box()]).toEqual([[], null])
    wantNotifications()
    await open(SETTINGS)
    expect([reactions.asked, box()?.checked]).toEqual([['keep'], true])
  })

  it('can be turned off and on for the account, and say so if that didn’t work', async () => {
    wantNotifications()
    await open(SETTINGS)
    await act(async () => box()!.click())
    await settle()
    expect([reactions.asked, box()!.checked]).toEqual([['keep', 'false'], false])
    reactions.isFailing = true
    await act(async () => box()!.click())
    await settle()
    expect([box()!.checked, page.querySelector('.reaction-notifications .error')?.textContent]).toEqual([false, expect.stringContaining('isn’t your mistake')])
    expect(page.querySelector('.reaction-notifications .push-failure > .quiet')?.textContent).toContain('no connection')
  })

  it('say why they can’t be turned on where the account has rules that this would change', async () => {
    reactions.isBlocked = true
    wantNotifications()
    await open(SETTINGS)
    expect([box()!.checked, box()!.disabled, page.querySelector('.reaction-notifications .quiet')?.textContent]).toEqual([false, true, expect.stringContaining('rules from another app')])
  })

  it('are there to turn off as long as they’re on for the account, also with notifications off here', async () => {
    reactions.isOn = true
    await open(SETTINGS)
    expect([reactions.asked, box()?.checked]).toEqual([[], true])
  })

  it('stay while nobody knows whether what’s new is one, and a message’s own goes only with its proof', async () => {
    reactions.isSettled = false
    wantNotifications()
    chat.unproven.add('!a:x $unproven')
    shown = notices(['!a:x room', '!a:x $unproven', '!a:x reactions $mine'], tag => { shown = shown.filter(one => one.tag !== tag) })
    const tags = () => shown.map(({tag}) => tag)
    chat.rooms = [{id: '!a:x', name: 'Dinner', unread: 0}]
    await open()
    expect(tags()).toEqual(['!a:x $unproven', '!a:x reactions $mine'])
    reactions.isSettled = true
    await changeRooms([...chat.rooms])
    await settle()
    expect(tags()).toEqual(['!a:x $unproven'])
  })

  it('end with the last device that has notifications on', async () => {
    wantNotifications()
    await open(SETTINGS)
    registered.add('another device')
    await press('Turn off')
    await settle()
    expect(reactions.asked).toEqual(['keep'])
    registered.clear()
    await press('Turn on')
    await settle()
    await press('Turn off')
    await settle()
    expect(reactions.asked).toEqual(['keep', 'keep', 'leave'])
  })

  it('are tried again once there’s a connection', async () => {
    reactions.isFailing = true
    wantNotifications()
    await open()
    const online = () => act(async () => void dispatchEvent(new Event('online')))
    ;[reactions.isFailing, reactions.asked] = [false, []]
    await online()
    await online()
    await settle()
    expect(reactions.asked).toEqual(['keep'])
  })
})

describe('when syncing gets into trouble', () => {
  const say = (state: string) => act(async () => engines.at(-1)!.sync.forEach(listener => listener(state)))
  const isRunning = () => vi.waitFor(async () => {
    await settle()
    expect(page.querySelector('.shell')).not.toBeNull()
  })
  const notice = () => page.querySelector('.sync-notice')?.textContent ?? null
  const failForAWhile = async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    await say('failing')
    await act(async () => void vi.advanceTimersByTime(WAIT_MS))
    vi.useRealTimers()
  }

  it('starts an engine that is stuck again, once, and then only says so', async () => {
    await open()
    const before = engines.length
    await say('stuck')
    await isRunning()
    expect([engines.length, engines[before - 1].ended]).toEqual([before + 1, true])
    expect(notice()).toBeNull()
    await say('stuck')
    await failForAWhile()
    expect(engines.length).toBe(before + 1)
    expect(notice()).toContain('New messages aren’t arriving')
  })

  it('starts none before the one before has finished writing', async () => {
    await open()
    let finish = () => {}
    const before = engines.length
    engines.at(-1)!.ending = new Promise(resolve => { finish = resolve })
    await say('stuck')
    await settle()
    expect([engines.length, engines.at(-1)!.ended]).toEqual([before, true])
    finish()
    await isRunning()
    expect(engines.length).toBe(before + 1)
  })

  it('tries again after a while, for an app that stays open for days', async () => {
    await open()
    await say('stuck')
    await isRunning()
    const before = engines.length
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000)
    await say('stuck')
    await isRunning()
    expect(engines.length).toBe(before + 1)
  })

  it('leaves someone alone who is asked whether to sign out', async () => {
    await open('#/screen/settings')
    const before = engines.length
    await press('Sign out')
    await vi.waitFor(() => expect(asked()).not.toBeNull())
    await say('stuck')
    expect([asked() !== null, engines.length]).toEqual([true, before])
    await answer('Cancel')
  })

  it('says that a file that’s still on its way won’t get there after signing out', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('caches', {open: async () => ({keys: async () => []})})
    await open('#/screen/settings')
    delivering.isOne = true
    await press('Sign out')
    expect(await answer('Cancel')).toContain(FILE_IS_LOST)
    delivering.isOne = false
  })

  it('asks again if signing out would cost more by now than it said', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('caches', {open: async () => ({keys: async () => []})})
    await open('#/screen/settings')
    await press('Sign out')
    await vi.waitFor(() => expect(asked()).not.toBeNull())
    delivering.isOne = true
    expect(await answer('Sign out')).not.toContain(FILE_IS_LOST)
    await settle()
    expect(await answer('Cancel')).toMatch(new RegExp(`This has changed since you were asked[^]*${FILE_IS_LOST}`))
    delivering.isOne = false
    expect(localStorage.getItem('achat.erasing')).toBeNull()
  })

  it.each(['only in this page', 'shared from another app'])('says that signing out deletes what isn’t sent: %s', async where => {
    const waiting = where === 'shared from another app' ? [{url: '/share/1'}] : []
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('caches', {open: async () => ({keys: async () => waiting})})
    await open('#/screen/settings')
    const {stayOpen} = await import('./stayOpen')
    const sent = waiting.length ? () => {} : stayOpen({unsent: true})
    await press('Sign out')
    expect(await answer('Cancel')).toContain(UNSENT_IS_LOST)
    sent()
    waiting.length = 0
    await press('Sign out')
    expect(await answer('Cancel')).not.toContain(UNSENT_IS_LOST)
  })

  it.each([[true, 'come back when you sign in again and enter your recovery key'], [false, 'aren’t in your backup yet.*keep achat open']])(
    'says before signing out what becomes of the messages, if they are backed up: %s', async (backedUp, words) => {
      account.backedUp = backedUp
      await open('#/screen/settings')
      await press('Sign out')
      expect(await answer('Cancel')).toMatch(new RegExp(words))
    })

  it('takes what shows while achat is closed away as soon as somebody signs out, before the server has answered', async () => {
    await open('#/screen/settings')
    vi.stubGlobal('indexedDB', {databases: async () => []})
    localStorage.setItem('achat.notifications', '{"wanted":true}')
    localStorage.setItem('achat.reminder-push', '{}')
    const answered = Promise.withResolvers<null>()
    account.logout = () => answered.promise
    await press('Sign out')
    await answer('Sign out')
    await vi.waitFor(() => expect(localStorage.getItem('achat.erasing')).not.toBeNull())
    await settle()
    expect([localStorage.getItem('achat.notifications'), localStorage.getItem('achat.reminder-push'), localStorage.getItem('achat.erasing') !== null]).toEqual([null, null, true])
    account.logout = async () => null
    answered.resolve(null)
    await vi.waitFor(async () => {
      await settle()
      expect(localStorage.getItem('achat.erasing')).toBeNull()
    }, 5000)
  })

  describe('with extensions, whose code stays in the page', () => {
    const [OWN, OF_ACHAT] = ['achat.extension own @me:x', 'achat-extensions-v1']
    const reload = vi.fn()
    beforeEach(() => { vi.spyOn(location, 'reload').mockImplementation(reload.mockReset()) })
    afterEach(() => {
      extensions.haveRun = false
      account.signedIn = true
    })

    it.each([[true, 1], [false, 0]])('deletes their code and what was decided about them, and goes on in a new page if one ran here: %s', async (haveRun, times) => {
      await open('#/screen/settings')
      extensions.haveRun = haveRun
      const drop = vi.fn(async (name: string) => name !== '')
      vi.stubGlobal('caches', {delete: drop, has: async () => false, open: async () => ({match: async () => undefined, keys: async () => []})})
      vi.stubGlobal('indexedDB', {databases: async () => []})
      localStorage.setItem(OWN, '{}')
      const before = engines.length
      await press('Sign out')
      await answer('Sign out')
      await vi.waitFor(async () => {
        await settle()
        expect(reload.mock.calls.length + engines.length - before, 'a new page, or the next to sign in').toBe(1)
      }, 5000)
      expect([localStorage.getItem(OWN), drop.mock.calls.flat().includes(OF_ACHAT), reload.mock.calls.length]).toEqual([null, true, times])
    })

    it('lets nobody sign in on such a page, however it got there', async () => {
      await open()
      extensions.haveRun = true
      ;[account.signedIn, account.wasSignedOut] = [false, false]
      await act(async () => engines.at(-1)!.tell.forEach(listener => listener({type: 'session_ended', reason: 'signed_out'})))
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), 5000)
      account.wasSignedOut = true
      expect(asksForServer()).toBe(false)
    })
  })

  it('says so over everything else when text isn’t kept', async () => {
    chat.textsAreKept = false
    await open()
    expect(page.querySelector('.shell > [role=alert]')!.textContent).toContain('isn’t kept on this device')
    chat.textsAreKept = true
  })

  it('names whose messages go too', async () => {
    account.backedUp = true
    account.others = [{account_id: 'a2', user_id: '@ann:x'}]
    vi.stubGlobal('indexedDB', {databases: async () => []})
    await open('#/screen/settings')
    await press('Sign out')
    expect(await answer('Cancel')).toMatch(/@ann:x was signed in here before, and their messages and keys are deleted too.*\nYour messages come back/s)
    account.others = []
  })

  it('waits with that until someone has finished recording', async () => {
    await open()
    const {stayOpen} = await import('./stayOpen')
    const before = engines.length
    const finished = stayOpen()
    await say('stuck')
    expect(engines.length).toBe(before)
    finished()
    await say('stuck')
    await isRunning()
    expect(engines.length).toBe(before + 1)
  })

  it('says that messages aren’t arriving until they do', async () => {
    await open()
    const before = engines.length
    await failForAWhile()
    expect(notice()).toContain('New messages aren’t arriving')
    await say('fine')
    expect([notice(), engines.length]).toEqual([null, before])
  })
})

describe('without Settings open', () => {
  it('registers for notifications again at every start', async () => {
    wantNotifications()
    await open()
    await vi.waitFor(() => expect([...registered]).toEqual(['key1']))
    expect(headings()).toEqual([])
  })

  it('checks the notification test at every start', async () => {
    takePartInTest()
    await open()
    await vi.waitFor(() => expect(testReports).toEqual(['lost', 'subscribe']))
    expect(headings()).toEqual([])
  })

  it('keeps what a notification needs to know about rooms for the service worker, and takes down notifications for what was read', async () => {
    const closed: string[] = []
    const kept = () => JSON.parse(names ?? 'null', (key, value: unknown) => (key === 'counts' ? undefined : value)) as unknown
    chat.threads = {$new: 1, $quiet: 0}
    shown = notices(['!a:x', '!a:x $new', '!a:x $quiet', '!a:x $read', '!b:x'], tag => closed.push(tag))
    wantNotifications()
    await open()
    await vi.waitFor(() => expect(kept()).toEqual({'!a:x': {name: 'Dinner'}, '!b:x': {name: 'Work', person: '@w:x'}}))
    expect(closed).toEqual(['!a:x $quiet', '!a:x $read', '!b:x'])
    chat.threads = {}
    await changeRooms([{id: '!a:x', name: 'Supper', unread: 0}])
    await vi.waitFor(() => expect(kept()).toEqual({'!a:x': {name: 'Supper'}}))
    expect(closed).toEqual(expect.arrayContaining(['!a:x', '!a:x $new']))
  })

  it('takes down only what was read for certain, also before it has heard from the server', async () => {
    const closed: string[] = []
    const counts: number[] = []
    vi.stubGlobal('navigator', {...navigator, setAppBadge: async (count: number) => { counts.push(count) }})
    chat.live = false
    wantNotifications()
    await open()
    await vi.waitFor(() => expect(names).not.toBeNull())
    chat.unproven.add('!b:x')
    shown = notices(['!a:x', '!b:x'], tag => closed.push(tag))
    await changeRooms([{id: '!a:x', name: 'Dinner', unread: 0}, {id: '!b:x', name: 'Work', unread: 0}])
    await vi.waitFor(() => expect(names).toContain('Work'))
    await vi.waitFor(() => expect(closed).toEqual(['!a:x']))
    expect(counts).toEqual([])
    chat.live = true
    chat.unproven.clear()
    await changeRooms(chat.rooms)
    await vi.waitFor(() => expect(closed).toContain('!b:x'))
    expect(counts).toEqual([0])
  })

  it('leaves for the service worker how many are unread, once it has heard from the server, and when all of that is sure', async () => {
    const told: unknown[] = []
    const {serviceWorker} = navigator
    const registration = {...await serviceWorker.getRegistration(), active: {postMessage: ({countAgain}: {countAgain?: unknown}) => { if (countAgain) told.push(countAgain) }}}
    vi.stubGlobal('navigator', {...navigator, serviceWorker: {...serviceWorker, getRegistration: async () => registration}})
    const look = (state: string) => act(async () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state as DocumentVisibilityState)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const now = (unread: number) => changeRooms([{id: '!a:x', name: 'Dinner', unread}])
    const counts = () => (JSON.parse(names ?? '{}') as Record<string, {counts?: object}>)['!a:x']?.counts
    chat.live = false
    chat.threads = {$t: 2}
    wantNotifications()
    await look('hidden')
    await open()
    await vi.waitFor(() => expect(names).not.toBeNull())
    expect([counts(), told]).toEqual([undefined, []])
    chat.live = true
    await now(5)
    await vi.waitFor(() => expect(told).toEqual([{isSure: false, reading: []}]))
    expect(counts()).toMatchObject({all: {left: 5}, threads: {$t: {left: 2}}})
    await look('visible')
    await vi.waitFor(() => expect(told).toEqual([{isSure: false, reading: []}, {isSure: true, heardUntil: expect.any(Number), reading: []}]))
    // Elsewhere that would show each of them on the screen again.
    vi.stubGlobal('Notification', {permission: 'granted', prototype: {}})
    await now(1)
    await vi.waitFor(() => expect(counts()).toMatchObject({all: {left: 1}}))
    expect(told).toHaveLength(2)
  })

  it('has the number of unread messages again after notifications were off', async () => {
    const counts: number[] = []
    vi.stubGlobal('navigator', {...navigator, setAppBadge: async (count: number) => { counts.push(count) }})
    chat.rooms = [{id: '!a:x', name: 'Dinner', unread: 1}]
    wantNotifications()
    await open()
    await vi.waitFor(() => expect(counts).toEqual([1]))
    const {turnOffMessagePush, turnOnMessagePush} = await import('@/features/messagePush')
    const registrar = {session: 'D1', register: async () => {}, unregister: async () => {}, isRegistered: async () => true}
    await act(() => turnOffMessagePush(registrar))
    expect(counts).toEqual([1, 0])
    await act(() => turnOnMessagePush(registrar))
    await vi.waitFor(() => expect(counts).toEqual([1, 0, 1]))
  })

  it('does so in the background, too, whether or not it knew that something was unread there', async () => {
    const closed: string[] = []
    const look = (state: string) => act(async () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state as DocumentVisibilityState)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    chat.threads = {$known: 1}
    wantNotifications()
    await look('hidden')
    await open()
    await vi.waitFor(() => expect(names).not.toBeNull())
    chat.unproven.add('!a:x $unsure')
    shown = notices(['!a:x $known', '!a:x $sooner', '!a:x $unsure'], tag => closed.push(tag))
    chat.threads = {}
    await changeRooms([{id: '!a:x', name: 'Dinner', unread: 1}])
    await vi.waitFor(() => expect(new Set(closed)).toEqual(new Set(['!a:x $known', '!a:x $sooner'])))
    chat.unproven.clear()
    await look('visible')
    await vi.waitFor(() => expect(closed).toContain('!a:x $unsure'))
  })

  it('leaves names and notifications alone until the rooms have loaded', async () => {
    const close = vi.fn()
    shown = notices(['!a:x'], close)
    chat.rooms = []
    wantNotifications()
    await open()
    await vi.waitFor(() => expect(registered.size).toBe(1))
    await settle()
    expect([names, close.mock.calls.length]).toEqual([null, 0])
  })

  it('says that notifications stopped, until that’s answered', async () => {
    wantNotifications()
    permission = 'denied'
    await open()
    expect(banners()).toEqual([expect.stringContaining('Notifications are blocked')])
    await press('Turn off')
    await vi.waitFor(() => expect(banners()).toEqual([]))
    await open()
    expect(banners()).toEqual([])
  })

  it('says that a subscription was lost and can’t be replaced, until it can', async () => {
    wantNotifications()
    needsTap = true
    await open()
    await vi.waitFor(() => expect(banners()).toEqual(['Notifications stopped working on this device.']))
    needsTap = false
    await press('Turn on')
    await settle()
    expect(banners(), 'someone who turned them on sees that it worked').toEqual(['Notifications are on. They also come while achat is closed.'])
    await press('OK')
    expect(banners()).toEqual([])
  })

  it.each([
    ['above the list of chats', '', () => page.querySelector('.banner')],
    ['in Settings', '#/screen/settings', () => page.querySelector('[aria-label="Notifications"]')],
  ])('says in plain words why they can’t be turned on, with the browser’s own below: %s', async (_, hash, place) => {
    await open(hash)
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    await vi.waitFor(() => expect(page.querySelector('[data-settling]')).toBeNull())
    await act(async () => [...place()!.querySelectorAll('button')].find(({textContent}) => textContent === 'Turn on')!.click())
    await settle()
    expect(place()!.querySelector('[role=alert]')!.textContent).toMatch(/achat’s server didn’t answer/)
    expect(place()!.querySelector('.push-failure .quiet')!.textContent).toContain('Failed to fetch')
  })

  it('keeps no names while notifications are off, and has them as soon as they’re on', async () => {
    await open()
    expect(names).toBeNull()
    await press('Turn on')
    await vi.waitFor(() => expect(names).toContain('Dinner'))
  })

  it('tells an iPhone once, in one line, that it needs the home screen', async () => {
    useBrowser({userAgent: 'iPhone'})
    await open()
    expect(banners()).toEqual([expect.stringContaining('Add to Home Screen')])
    await press('OK')
    expect(banners()).toEqual([])
    await open()
    expect(banners()).toEqual([])
    await open('#/screen/settings')
    expect(section('Notifications')).toContain('home screen')
  })

  it('offers to be installed after the question about notifications, also if the browser was ready before anything was drawn', async () => {
    await open('', () => void dispatchEvent(Object.assign(new Event('beforeinstallprompt', {cancelable: true}), {prompt: async () => {}})))
    expect(banners()).toEqual([expect.stringContaining('Get notified')])
    await press('Not now')
    expect(banners()).toEqual([expect.stringContaining('Install achat?')])
  })

  it('says when the notification test lost its subscription', async () => {
    takePartInTest()
    needsTap = true
    await open()
    await vi.waitFor(() => expect(banners()).toContain('The notification test stopped on this device.'))
    expect(testReports).toEqual(['lost'])
  })

  it('says once that transcribing ended the app', async () => {
    localStorage.setItem('achat.notifications', '{"wanted":false}')
    localStorage.setItem('achat.transcription-loaded', '1')
    await open()
    expect(banners()).toEqual([expect.stringContaining('ended while it was transcribing')])
    await press('OK')
    expect(banners()).toEqual([])
    await open()
    expect(banners()).toEqual([])
  })
})

it('has a screen for the recovery key', async () => {
  await open('#/screen/recovery')
  expect(page.textContent).toContain('Make a new recovery key')
})

describe('Settings', () => {
  it('ends with the account and what the app is', async () => {
    await open('#/screen/settings')
    expect(headings()).toEqual(['Recovery', 'Keyboard shortcuts', 'Previews of links you send', 'Photos you send', 'Videos you send', 'Notifications', 'Default reaction', 'What others see', 'Voice messages as text', 'Sending files', 'Change achat', texts.extensions, 'Notification test', 'Account', 'About'])
    expect(section('Recovery')).toContain('Recovery is on.')
    expect(section('Account')).toContain('@me:x')
    expect(page.querySelector('[aria-label=About] a')?.getAttribute('href')).toMatch(/^https:\/\/github\.com\/Stvad\/achat\/tree\/./)
  })

  it('leaves the list usable beside it, and closes with the same button', async () => {
    await open('#/screen/settings')
    const gear = page.querySelector<HTMLAnchorElement>('.settings-link')!
    expect([gear.closest('[inert]'), gear.getAttribute('aria-label'), gear.getAttribute('href')]).toEqual([null, 'Close settings', '#/'])
  })

  it('is unlike other screens, which keep the keyboard and screen readers out of the list they cover', async () => {
    await open('#/screen/new')
    const reachable = (selector: string) => !page.querySelector(selector)!.closest('[inert]')
    expect([reachable('.settings-link'), reachable('.screen')]).toEqual([false, true])
    await act(async () => { location.hash = '#/' })
    await settle()
    expect(reachable('.settings-link')).toBe(true)
  })

  it('shares the place of a conversation with a screen that asks for it, and nothing says to pick a room beside any', async () => {
    const at = async (hash: string) => {
      await open(hash)
      return {
        isBeside: !!page.querySelector('.shell > main > .screen'), isOverList: !!page.querySelector('nav > .screen'), view: page.querySelector<HTMLElement>('.shell')!.dataset.view,
        isListUsable: !page.querySelector('.settings-link')!.closest('[inert]'), asks: page.textContent!.includes('Pick a room.'),
      }
    }
    expect(await at('#/screen/extensions')).toEqual({isBeside: true, isOverList: false, view: 'main', isListUsable: true, asks: false})
    expect(await at('#/screen/new')).toEqual({isBeside: false, isOverList: true, view: 'list', isListUsable: false, asks: false})
    expect(await at('#/')).toMatchObject({isBeside: false, isOverList: false, asks: true})
  })

  it('stays as it is during a tap when notifications turn out to have stopped', async () => {
    wantNotifications()
    needsTap = true
    useBrowser({onLine: false})
    await open('#/screen/settings')
    expect(section('Notifications')).toContain('Notifications are on.')
    const happen = (type: string) => act(async () => void page.dispatchEvent(new Event(type, {bubbles: true})))
    await happen('pointerdown')
    useBrowser()
    await act(async () => void dispatchEvent(new Event('online')))
    await settle()
    expect(section('Notifications')).toContain('Notifications are on.')
    await happen('pointercancel')
    expect(section('Notifications')).toContain('Notifications stopped working')
  })

  it('has no heading for what this browser can’t do', async () => {
    useBrowser({serviceWorker: undefined})
    Reflect.deleteProperty(navigator, 'serviceWorker')
    await open('#/screen/settings')
    expect(headings()).toEqual(['Recovery', 'Keyboard shortcuts', 'Previews of links you send', 'Photos you send', 'Videos you send', 'Default reaction', 'What others see', 'Voice messages as text', 'Sending files', 'Change achat', texts.extensions, 'Account', 'About'])
  })
})

describe('erasing this device in a browser whose storage process ends over it, so that React never draws again', () => {
  const reload = vi.fn()
  beforeEach(() => {
    reload.mockReset()
    vi.spyOn(location, 'reload').mockImplementation(reload)
    indexedDBWith([])
  })
  afterEach(() => localStorage.removeItem('achat.erasing'))

  /** Only what erasing asks of it. */
  const indexedDBWith = (names: string[]) => vi.stubGlobal('indexedDB', {
    databases: async () => names.map(name => ({name})),
    deleteDatabase: () => { throw new Error('nothing here to delete') },
  })
  const channelsDie = () => vi.stubGlobal('MessageChannel', class { port1 = {}; port2 = {postMessage: () => {}} })
  const start = async () => {
    vi.resetModules()
    const {App} = await import('./App')
    await act(async () => root.render(<App callback={null} />))
  }

  it('goes on in a new page, once all of it is gone', async () => {
    channelsDie()
    localStorage.setItem('achat.erasing', '1')
    reload.mockImplementation(() => expect(localStorage.getItem('achat.erasing')).toBeNull()) // or that page would erase and reload again
    await start()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), 3000)
  })

  it.each([false, true])('asks before it tries again when some may be left, because by itself that could go on forever', async wanted => {
    const confirm = vi.fn(() => wanted)
    vi.stubGlobal('confirm', confirm)
    channelsDie()
    vi.stubGlobal('indexedDB', {databases: async () => { throw new Error('broken') }})
    localStorage.setItem('achat.erasing', '1')
    await start()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining(SOME_MAY_BE_LEFT)), 8000)
    expect(reload).toHaveBeenCalledTimes(wanted ? 1 : 0)
    expect(localStorage.getItem('achat.erasing')).toBe('1')
  })

  it('forgets the last uploads, how fast they went, and how large a file the server takes', async () => {
    channelsDie()
    const uploads = ['achat.uploads', 'achat.upload-speeds']
    for (const key of ['achat.erasing', ...uploads]) localStorage.setItem(key, '[1]')
    const forget = vi.spyOn(caches, 'delete')
    await start()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), 3000)
    expect(uploads.map(key => localStorage.getItem(key))).toEqual([null, null])
    expect(forget).toHaveBeenCalledWith('achat-upload-limit')
  })

  it('says that all is erased when only the empty place of the login can’t be deleted', async () => {
    const databases = new IDBFactory()
    await new Promise<void>(resolve => {
      const opening = databases.open('achat-session', 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore('session')
      opening.onsuccess = () => {
        opening.result.close()
        resolve()
      }
    })
    databases.deleteDatabase = () => ({}) as IDBOpenDBRequest
    vi.stubGlobal('indexedDB', databases)
    localStorage.setItem('achat.erasing', '1')
    await start()
    await vi.waitFor(() => expect(page.textContent).toContain('are erased from this device'), 8000)
    expect(page.textContent).not.toContain(SOME_MAY_BE_LEFT)
  })

  it('stays on the same page in any other browser', async () => {
    localStorage.setItem('achat.erasing', '1')
    await start()
    await vi.waitFor(() => expect(page.querySelector('.shell')).not.toBeNull(), 3000)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('before signing in', () => {
  beforeEach(() => { [account.signedIn, account.wasSignedOut] = [false, false] })
  afterEach(() => { [account.signedIn, account.wasSignedOut] = [true, true] })
  const start = async () => {
    vi.resetModules()
    const {App} = await import('./App')
    await act(async () => root.render(<App callback={null} />))
    await settle()
  }
  const homeScreenFirst = () => page.querySelector('.gate')!.textContent.includes('Add to Home Screen')

  it('says on an iPhone that the home screen comes first', async () => {
    useBrowser({userAgent: 'iPhone'})
    await start()
    expect([homeScreenFirst(), page.querySelector('form')]).toEqual([true, expect.anything()])
  })

  it.each([['on Android', {}], ['in the app on the home screen', {userAgent: 'iPhone', standalone: true}]])('says nothing of it %s', async (_, browser) => {
    useBrowser(browser)
    await start()
    expect([homeScreenFirst(), page.querySelector('form')]).toEqual([false, expect.anything()])
  })

  it('says nothing of it to somebody whose keys are in this browser', async () => {
    account.wasSignedOut = true
    useBrowser({userAgent: 'iPhone'})
    await start()
    await press('Sign in again')
    expect([homeScreenFirst(), page.querySelector('form')]).toEqual([false, expect.anything()])
  })

  it('leaves nothing for notifications of an account that’s gone, also if it signed out in a version that didn’t know of it', async () => {
    names = 'Dinner'
    account.wasSignedOut = true
    await start()
    expect(names, 'the server ended the login, and it can come back').toBe('Dinner')
    account.wasSignedOut = false
    await start()
    expect([names, page.querySelector('form')]).toEqual([null, expect.anything()])
  })

  it('nor when the page was loaded again for that', async () => {
    account.wasSignedOut = true
    sessionStorage.setItem('achat.sign-in-again', 'yes')
    names = 'Dinner'
    useBrowser({userAgent: 'iPhone'})
    await start()
    expect([homeScreenFirst(), page.querySelector('form')]).toEqual([false, expect.anything()])
    expect(names, 'the login can come back').toBe('Dinner')
  })
})

describe('what isn’t on the device when achat can’t go on', () => {
  afterEach(() => { account.signedIn = true })
  const lake = {name: 'Hidden photo', file: new File(['abc'], 'lake.jpg')}
  const offered = () => [...page.querySelectorAll('.unsent-here li > span')].map(({textContent}) => textContent)
  const endLogin = async () => {
    account.signedIn = false
    await act(async () => engines.at(-1)!.tell.forEach(listener => listener({type: 'session_ended', reason: 'signed_out'})))
    await settle()
  }

  it('can be saved after the server signed this device out', async () => {
    await open()
    const {stayOpen} = await import('./stayOpen')
    const save = vi.spyOn(await import('./save'), 'save').mockResolvedValue(true)
    stayOpen({unsent: true})
    stayOpen({unsent: true, handOver: async () => null})
    stayOpen({unsent: true, handOver: () => new Promise(() => {})})
    const gone = stayOpen({unsent: true, handOver: async () => lake})
    await endLogin()
    expect(page.textContent).toContain('The server says this device was signed out.')
    expect(offered(), 'whatever else takes long, or is on the device after all').toEqual(['Hidden photo'])
    await press('Save')
    expect(save).toHaveBeenCalledExactlyOnceWith(lake.file, 'lake.jpg')
    await act(async () => gone())
    expect(offered(), 'if it got onto the device after all').toEqual([])
  })

  it.each(['taken over by another tab', 'crashed'])('can be saved after achat was %s', async why => {
    await open()
    const {stayOpen} = await import('./stayOpen')
    stayOpen({unsent: true, handOver: async () => lake})
    await act(async () => (why === 'crashed' ? engines.at(-1)!.crash!('It broke.') : takeOver.now()))
    await settle()
    expect(page.textContent).toContain(why === 'crashed' ? 'It broke.' : 'achat moved to another tab.')
    expect(offered()).toEqual(['Hidden photo'])
  })

  it('can still be saved by someone who went on before all of it was there', async () => {
    await open()
    const {stayOpen} = await import('./stayOpen')
    let finish: (found: typeof lake) => void = () => {}
    const recording = new Promise<typeof lake>(resolve => { finish = resolve })
    stayOpen({unsent: true, handOver: () => recording})
    await endLogin()
    await press('Sign in again')
    await act(async () => finish(lake))
    expect([asksForServer(), offered()]).toEqual([true, ['Hidden photo']])
  })

  it('isn’t held on to after this device was erased, also what comes while the app goes away', async () => {
    await open('#/screen/settings')
    const {stayOpen, mayInterrupt} = await import('./stayOpen')
    stayOpen({unsent: true, handOver: async () => lake})
    account.signedIn = false
    vi.stubGlobal('indexedDB', {databases: async () => []})
    const late = vi.fn(() => stayOpen({unsent: true, handOver: async () => lake}))
    Object.defineProperty(engines.at(-1)!, 'ending', {get: async () => { if (!late.mock.calls.length) late() }})
    await press('Sign out')
    await answer('Sign out')
    await vi.waitFor(async () => {
      await settle()
      expect(page.textContent).toContain('Sign in again')
    }, 5000)
    expect(late).toHaveBeenCalled()
    expect([offered(), mayInterrupt()]).toEqual([[], true])
  })

  it('leaves no question of a login that has ended', async () => {
    await open()
    const {ask} = await import('./ask')
    let asking!: Promise<boolean>
    await act(async () => { asking = ask({title: 'Leave “Lake”?', yes: 'Leave'}) })
    expect(asked()).toBe('Leave “Lake”?')
    await endLogin()
    expect([asked(), await asking]).toEqual([null, false])
    account.signedIn = true
  })

  it('isn’t held on to once somebody is signed in again', async () => {
    await open()
    const {stayOpen, mayInterrupt} = await import('./stayOpen')
    stayOpen({unsent: true, handOver: async () => lake})
    await endLogin()
    expect([offered(), mayInterrupt()]).toEqual([['Hidden photo'], false])
    account.signedIn = true
    await act(async () => engines.at(-1)!.tell.forEach(listener => listener({type: 'session_ended', reason: 'signed_out'})))
    await settle()
    expect([offered(), mayInterrupt()]).toEqual([[], true])
  })
})

describe('starting in a browser whose process for the storage ends meanwhile, so that React never draws again', () => {
  const [reload, confirm] = [vi.fn(), vi.fn()]
  beforeEach(() => {
    vi.spyOn(location, 'reload').mockImplementation(reload.mockReset())
    vi.stubGlobal('confirm', confirm.mockReset())
  })
  afterEach(() => { [broken.reason, window.name] = [null, ''] })
  const start = async () => {
    vi.resetModules()
    const {App} = await import('./App')
    await act(async () => root.render(<App key={Math.random()} callback={null} />))
  }
  const until = (isSo: () => void) => act(() => vi.waitFor(isSo, {timeout: 10_000}))

  it.each([null, 'The engine didn’t start'])('goes on in a new page, by itself only once, because that could go on forever: %s', async reason => {
    broken.reason = reason
    vi.stubGlobal('MessageChannel', class { port1 = {}; port2 = {postMessage: () => {}} })
    await start()
    await until(() => expect(reload).toHaveBeenCalled())
    expect([reload.mock.calls.length, confirm.mock.calls.length]).toEqual([1, 0])
    expect(engines.at(-1)!.ended, 'a login that’s being saved isn’t cut off').toBe(true)
    for (const [wanted, times] of [[false, 1], [true, 2]] as const) {
      confirm.mockReset().mockReturnValue(wanted)
      await start()
      await until(() => expect([reload.mock.calls.length, confirm.mock.calls.length]).toEqual([times, 1]))
    }
  })

  it('stays on the same page when the browser was only too busy to say in time that it can draw', async () => {
    window.name = 'achat.could-not-draw'
    vi.stubGlobal('MessageChannel', class {
      port1 = {onmessage: () => {}}
      asked = 0
      port2 = {postMessage: () => { if (++this.asked > 1) this.port1.onmessage() }}
    })
    await start()
    await until(() => expect(window.name).toBe(''))
    expect([reload.mock.calls.length, confirm.mock.calls.length]).toEqual([0, 0])
  })

  it.each([null, 'The engine didn’t start'])('stays on the same page in any other browser, and may do it by itself again later: %s', async reason => {
    broken.reason = reason
    window.name = 'achat.could-not-draw'
    await start()
    await until(() => expect(window.name).toBe(''))
    expect(reason ? page.textContent!.includes(reason) : !!page.querySelector('.shell')).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('signing in again after the server ended the login', () => {
  const reload = vi.fn()
  beforeEach(() => {
    vi.spyOn(location, 'reload').mockImplementation(reload.mockReset())
    account.signedIn = false
  })
  afterEach(() => {
    account.signedIn = true
    extensions.haveRun = false
    sessionStorage.clear()
  })
  const start = async () => {
    vi.resetModules()
    const {App} = await import('./App')
    await act(async () => root.render(<App key={Math.random()} callback={null} />))
    await settle()
  }

  it('happens on the same page', async () => {
    await start()
    await press('Sign in again')
    expect(asksForServer()).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  })

  it('happens on a new page, once, if this one has run an extension', async () => {
    await start()
    extensions.haveRun = true
    await press('Sign in again')
    expect(reload).toHaveBeenCalledOnce()
    expect(asksForServer()).toBe(false)
    extensions.haveRun = false
    await start()
    expect(asksForServer()).toBe(true)
    await start()
    expect(page.textContent).toContain('Your messages and keys are still here')
  })
})

it('a conversation opens with what was beside it, if there’s space', async () => {
  const thread = '#/room/!a%3Ax/thread/%24t'
  chat.rooms = [] // not known yet
  localStorage.setItem('achat.beside @me:x', JSON.stringify([thread]))
  for (const [width, address] of [[1280, thread], [1000, '#/room/!a%3Ax']] as const) {
    vi.stubGlobal('matchMedia', (query: string) => ({matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? Infinity), addEventListener: () => {}, removeEventListener: () => {}}))
    await open('#/room/!a%3Ax')
    expect(location.hash).toBe(address)
    await act(async () => root.render(null))
  }
})

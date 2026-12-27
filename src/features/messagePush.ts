// Notifications about new messages, on this device. No UI framework, so it works under any interface.
import {
  askPermission, closeNotifications, exclusively, holdSubscription, newSubscription, onSubscriptionReplaced, pushManager, pushSupport, releaseSubscription,
} from './pushSubscription'

/** The part of the chat API this needs. */
export interface Registrar {
  session: string
  /** With `contents`, pushes carry who wrote and the message, as the homeserver has it. */
  register(target: {endpoint: string; key: string; auth: string; contents: boolean}): Promise<void>
  unregister(key: string): Promise<void>
  isRegistered(key: string): Promise<boolean>
}

export type MessagePushState =
  | {kind: 'unsupported' | 'on' | 'blocked'}
  /** `asked` once someone has answered, or been told what it needs. */
  | {kind: 'off' | 'needs-home-screen'; asked: boolean}
  /** Wanted, but it couldn't be set up again without the person's help. */
  | {kind: 'broken'}

/** What a notification says: who wrote and what, only who and where, or only that something came. */
export type Shown = 'message' | 'name' | 'nothing'

interface Saved {
  wanted: boolean
  /** Missing means the whole message. */
  show?: Shown
  registered?: {key: string; session: string}
}

const STORAGE_KEY = 'achat.notifications'
const load = (): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Saved | null
  } catch {
    return null
  }
}

const readState = (): MessagePushState => {
  const support = pushSupport()
  const saved = load()
  if (support === 'needs-home-screen') return {kind: support, asked: !!saved}
  if (support !== 'ok') return {kind: support}
  if (!saved?.wanted) return {kind: 'off', asked: !!saved}
  return {kind: Notification.permission === 'granted' ? 'on' : 'blocked'}
}

let state: MessagePushState | null = null
const listeners = new Set<() => void>()
const setState = (next: MessagePushState) => {
  state = next
  listeners.forEach(listener => listener())
}
const save = (change: Saved) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({show: load()?.show, ...change} satisfies Saved))
  setState(readState())
}

export const shownInNotifications = (): Shown => load()?.show ?? 'message'

/** This device's push key, once the homeserver has it from this sign-in. */
export const registeredKey = (session: string): string | undefined => {
  const registered = load()?.registered
  return registered?.session === session ? registered.key : undefined
}

export const messagePushState = (): MessagePushState => (state ??= readState())
export const subscribeToState = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const connect = async (registrar: Registrar): Promise<void> => {
  const manager = await pushManager()
  const before = load()?.registered
  let subscription = await manager.getSubscription()
  // The server forgets a device once the push service says its subscription is dead. Registering
  // the same one again would never deliver anything.
  const wasRejected = before?.session === registrar.session && !(await registrar.isRegistered(before.key))
  if (subscription && wasRejected) {
    await subscription.unsubscribe()
    subscription = null
  }
  const {endpoint, keys} = (subscription ?? await newSubscription(manager)).toJSON()
  const key = keys!.p256dh
  // First, because without it the service worker shows only that something came.
  await rememberShown().catch(error => console.warn('What notifications show couldn’t be saved', error))
  await registrar.register({endpoint: endpoint!, key, auth: keys!.auth, contents: shownInNotifications() !== 'nothing'})
  holdSubscription('messages')
  save({wanted: true, registered: {key, session: registrar.session}})
  if (before && before.key !== key && before.session === registrar.session) await registrar.unregister(before.key)
}

export const turnOnMessagePush = async (registrar: Registrar): Promise<void> => {
  await askPermission()
  await exclusively(() => connect(registrar))
}

export const turnOffMessagePush = (registrar: Registrar): Promise<void> =>
  exclusively(async () => {
    const key = load()?.registered?.key
    if (key) await registrar.unregister(key)
    save({wanted: false})
    await releaseSubscription('messages')
    await wipe() // from now on nobody takes them down
  })

/** This device goes by it at once. If the homeserver can't be told now, this fails, and the next start tells it. */
export const showInNotifications = async (registrar: Registrar, show: Shown): Promise<void> => {
  save({...load(), wanted: true, show})
  await rememberShown()
  await closeNotifications(isAboutMessages) // they may say more than is wanted now
  await exclusively(async () => {
    if (load()?.wanted) await connect(registrar) // not after signing out meanwhile
  })
}

export const declineMessagePush = (): void => save({wanted: false})

/** Keeps it working from app start on: registers again each time, since subscriptions vanish,
 *  whenever the shared subscription is replaced, and after a failure when the person or the connection
 *  comes back. Returns a function that stops this. */
export const keepMessagePushWorking = (registrar: Registrar): (() => void) => {
  let failed = false
  const check = () => {
    failed = false
    if (readState().kind !== 'on') return
    exclusively(() => connect(registrar)).catch(async error => {
      failed = true
      console.warn('Notifications could not be renewed', error)
      // Offline is not broken: the subscription is still there and the next start tries again.
      const subscription = await pushManager().then(manager => manager.getSubscription()).catch(() => null)
      if (!subscription && navigator.onLine) setState({kind: 'broken'})
    })
  }
  const tryAgain = () => { if (failed && document.visibilityState === 'visible') check() }
  check()
  addEventListener('online', tryAgain)
  document.addEventListener('visibilitychange', tryAgain)
  const stopFollowing = onSubscriptionReplaced(() => {
    const known = load()?.registered?.key
    void pushManager().then(manager => manager.getSubscription()).then(subscription => {
      if (subscription?.toJSON().keys?.p256dh !== known) check()
    }, () => {})
  })
  return () => {
    stopFollowing()
    removeEventListener('online', tryAgain)
    document.removeEventListener('visibilitychange', tryAgain)
  }
}

/** For the service worker (public/sw.js). Named for what it first held: under a new name, signing out
 *  would miss the old one. */
const KEPT = 'achat-room-names-v1'
const rememberShown = async (cache?: Cache) => (cache ?? await caches.open(KEPT)).put('/show', Response.json({show: shownInNotifications()}))

/** Of `NotificationLook`, what the service worker goes by. */
export interface KnownLook {
  show?: 'name' | 'nothing'
  silent?: boolean
  title?: string
}
/** From the least on, as in public/sw.js. */
const SAYS: readonly unknown[] = ['nothing', 'name', 'message'] satisfies Shown[]
/** What a notification needs to know about a room. */
export interface KnownRoom {
  id: string
  name: string
  /** The other person in a direct chat. */
  personId: string | null
  encrypted: boolean | null
  /** How one's own extensions want it (notificationLooks.ts). */
  look: KnownLook | null
  /** False while an extension that may want something can't say so. Then what it wanted before goes on, or a notification that
   *  comes just while achat starts would show what it shouldn't. */
  isSure: boolean
}

/** Where that's kept. Opened before anything takes time: if signing out deletes it meanwhile, nothing written
 *  to this one comes back. */
export const openKept = (): Promise<Cache> => caches.open(KEPT)

/** What's wanted now and what was before, where nobody can say whether that has changed. */
const orBefore = (now: KnownLook | null, before: KnownLook | undefined): KnownLook | null => {
  if (!before) return now
  const show = [now?.show, before.show].filter(each => each !== undefined).toSorted((a, b) => SAYS.indexOf(a) - SAYS.indexOf(b)).at(0)
  return {show, silent: now?.silent ?? before.silent, title: now?.title ?? before.title}
}
let turn: Promise<unknown> = Promise.resolve()
/** Gives them back with how they look now. One after the other, because each can go on from what the last one left. */
export const rememberRooms = (rooms: readonly KnownRoom[]): Promise<readonly KnownRoom[]> => {
  const opened = openKept() // not only when it's its turn
  const mine = turn.then(async () => write(await opened, rooms))
  opened.catch(() => {})
  turn = mine.catch(() => {})
  return mine
}
const write = async (cache: Cache, rooms: readonly KnownRoom[]): Promise<readonly KnownRoom[]> => {
  await rememberShown(cache)
  const before = rooms.every(({isSure}) => isSure) ? {} : await cache.match('/rooms').then(kept => kept?.json()).catch(() => {}) as Record<string, {look?: KnownLook} | undefined> | undefined ?? {}
  const known = rooms.map(room => (room.isSure ? room : {...room, look: orBefore(room.look, before[room.id]?.look)}))
  await cache.put('/rooms', Response.json(Object.fromEntries(known.map(({id, name, personId, encrypted, look}) =>
    [id, {name, person: personId, encrypted, ...(look && {look: {show: look.show, silent: look.silent, title: look.title}})}]))))
  return known
}

/** Takes down those that say more of a room than its `look` wants by now. */
export const closeWhatSaysTooMuch = async (rooms: readonly Pick<KnownRoom, 'id' | 'look'>[]): Promise<void> => {
  const most = new Map(rooms.flatMap(({id, look}) => (look?.show ? [[id, SAYS.indexOf(look.show)]] : [])))
  if (most.size) await closeNotifications((tag, data) => {
    const {roomId, show} = (data ?? {}) as {roomId?: string; show?: unknown}
    return isAboutMessages(tag) && SAYS.indexOf(show) > (most.get(roomId ?? '') ?? SAYS.length)
  })
}

/** Those for messages begin with a room's id (`tagOf` in public/sw.js). Reminders (reminderPush.ts) stay until they're dealt with. */
const isAboutMessages = (tag: string) => tag.startsWith('!')

export interface ReadRoom {
  id: string
  unread: number
  unreadInRoom: number
  /** Those with something to be told about. */
  threads: readonly string[]
}
/** Where something is unread, by the tag of its notification. */
export const unreadPlaces = (rooms: readonly ReadRoom[]): ReadonlySet<string> => new Set(rooms.flatMap(({id, unread, unreadInRoom, threads}) =>
  [...(unread > 0 ? [id] : []), ...(unreadInRoom > 0 ? [`${id} room`] : []), ...threads.map(threadId => `${id} ${threadId}`)]))

/** Takes down notifications for rooms and threads with nothing left to read, wherever they were read. With
 *  `before`, only where something was unread by then: the app may not have heard yet of what others announce. */
export const clearReadNotifications = async (rooms: readonly ReadRoom[], before?: ReadonlySet<string>): Promise<void> => {
  const unread = unreadPlaces(rooms)
  await closeNotifications(tag => isAboutMessages(tag) && !unread.has(tag) && (!before || before.has(tag)))
}
/** On the app's icon. */
export const showUnreadCount = async (rooms: readonly {unread: number}[]): Promise<void> => {
  await navigator.setAppBadge?.(rooms.reduce((total, room) => total + room.unread, 0))
}

/** Leaves nothing about messages on the device or its screen. In this order: the service worker looks at what
 *  it may show once more after showing something. */
const wipe = async (wanted = () => true): Promise<void> => {
  try {
    await caches.delete(KEPT)
  } finally {
    if (wanted()) await Promise.all([closeNotifications(isAboutMessages, wanted), showUnreadCount([])])
  }
}

/** For signing out: nothing about this account may keep reaching the device. The server may not
 *  have heard about it, for example offline, so this ends the subscription from this side. The
 *  one case left is a device in the delivery test, which keeps the subscription until that ends. */
export const forgetNotifications = async (wanted: () => boolean): Promise<void> => {
  const forget = () => {
    localStorage.removeItem(STORAGE_KEY)
    setState(readState())
  }
  forget()
  const results = await Promise.allSettled([
    wipe(wanted),
    // Only this waits its turn: a change still running could otherwise save its result afterwards.
    exclusively(async () => {
      if (!wanted()) return
      forget()
      try {
        await wipe(wanted)
      } finally {
        if (await navigator.serviceWorker?.getRegistration() && wanted()) await releaseSubscription('messages', wanted)
      }
    }),
  ])
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

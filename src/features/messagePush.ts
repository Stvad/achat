// Notifications about new messages, on this device. No UI framework, so it works under any interface.
import '../../public/sw/kept.js'
import {
  askPermission, closeNotifications, exclusively, holdSubscription, newSubscription, onSubscriptionReplaced, pushManager, pushSupport, releaseSubscription,
  notificationsThere,
} from './pushSubscription'
import {isApple} from './pushTrouble'

/** The part of the chat API this needs. */
export interface Registrar {
  session: string
  /** With `contents`, pushes carry who wrote and the message, as the homeserver has it. */
  register(target: {endpoint: string; key: string; auth: string; contents: boolean}): Promise<void>
  unregister(key: string): Promise<void>
  isRegistered(key: string): Promise<boolean>
}

export type MessagePushState =
  | {kind: 'unsupported' | 'needs-home-screen' | 'on' | 'blocked'}
  /** `asked` once someone has answered. */
  | {kind: 'off'; asked: boolean}
  /** Wanted, but it couldn't be set up again without the person's help. */
  | {kind: 'broken'}

/** What a notification says: who wrote and what, only who and where, or only that something came. */
export type Shown = 'message' | 'name' | 'nothing'

interface Saved {
  wanted: boolean
  /** Missing means the whole message. */
  show?: Shown
  /** Texts only if the message surely is from whom it says. */
  onlyCertain?: boolean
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
  localStorage.setItem(STORAGE_KEY, JSON.stringify({show: load()?.show, onlyCertain: load()?.onlyCertain, ...change} satisfies Saved))
  setState(readState())
}

export const shownInNotifications = (): Shown => load()?.show ?? 'message'
export const showsOnlyCertain = (): boolean => load()?.onlyCertain === true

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

/** Goes up when this tab forgets all this. */
let forgotten = 0
/** In its turn. It stops once somebody has signed out since: the choice is gone then, and it would leave the default one. */
const connectInTurn = (registrar: Registrar, isWanted = () => true): Promise<void> => {
  const before = forgotten
  const isOver = () => forgotten !== before || !isWanted()
  return exclusively(() => connect(registrar, isOver))
}
const connect = async (registrar: Registrar, isOver: () => boolean): Promise<void> => {
  const manager = await pushManager()
  const before = load()?.registered
  let subscription = await manager.getSubscription()
  // The server forgets a device once the push service says its subscription is dead. Registering
  // the same one again would never deliver anything.
  const wasRejected = before?.session === registrar.session && !(await registrar.isRegistered(before.key))
  if (isOver()) return
  if (subscription && wasRejected) {
    await subscription.unsubscribe()
    subscription = null
  }
  const {endpoint, keys} = (subscription ?? await newSubscription(manager)).toJSON()
  const key = keys!.p256dh
  if (isOver()) return
  // First, because without it the service worker shows only that something came.
  await rememberShown().catch(error => console.warn('What notifications show couldn’t be saved', error))
  if (isOver()) return
  await registrar.register({endpoint: endpoint!, key, auth: keys!.auth, contents: shownInNotifications() !== 'nothing'})
  if (isOver()) return // what's kept by now can be the next login's
  holdSubscription('messages')
  save({wanted: true, registered: {key, session: registrar.session}})
  if (before && before.key !== key && before.session === registrar.session) await registrar.unregister(before.key)
}

export const turnOnMessagePush = async (registrar: Registrar): Promise<void> => {
  await askPermission()
  await connectInTurn(registrar)
}

export const turnOffMessagePush = (registrar: Registrar): Promise<void> =>
  exclusively(async () => {
    const key = load()?.registered?.key
    if (key) await registrar.unregister(key)
    save({wanted: false})
    try {
      await releaseSubscription('messages')
    } finally {
      await wipe() // from now on nobody takes them down
    }
  })

/** Leaves the choice for the service worker, and takes down what may say more than that, also if the storage fails just then. */
const holdTo = async (isStricter: boolean): Promise<void> => {
  try {
    const kept = await openKept()
    await rememberShown(kept)
    // Those of reminders (reminderPush.ts), also while nobody can read the list of them.
    if (shownInNotifications() !== 'message') await kept.put('/reminded', Response.json({}))
  } finally {
    if (isStricter) await closeNotifications(saysOfMessages)
  }
}

/** This device goes by it at once. If the homeserver can't be told now, this fails, and the next start tells it. */
export const showInNotifications = async (registrar: Registrar, show: Shown): Promise<void> => {
  save({...load(), wanted: true, show})
  const isWanted = () => load()?.wanted === true // it can be turned off meanwhile, and somebody can sign out
  const isHeld = await holdTo(true).then(() => true, error => {
    console.warn('What notifications show couldn’t be saved', error)
    return false
  })
  try {
    await connectInTurn(registrar, isWanted) // the homeserver has to hear of it all the same
  } finally {
    if (!isHeld && isWanted()) await holdTo(true) // also what came since then
  }
}

/** Only this device goes by it, so the homeserver needn't know. */
export const showOnlyCertain = async (onlyCertain: boolean): Promise<void> => {
  save({...load(), wanted: load()?.wanted ?? false, onlyCertain})
  await holdTo(onlyCertain) // they may show what isn't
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
    connectInTurn(registrar).catch(async error => {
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

/** What the service worker (public/sw.js) goes by, and its notes, by path. */
export interface Kept {
  match(path: string): Promise<Response | undefined>
  put(path: string, value: Response): Promise<unknown>
  delete(path: string): Promise<unknown>
  keys(): Promise<readonly string[]>
}
/** From public/sw/kept.js, which the service worker runs, too. */
const shared = () => (globalThis as unknown as {keptForNotifications: {make(): Promise<Kept>; open(): Promise<Pick<Kept, 'match' | 'put'>>; forget(wanted?: () => boolean): Promise<void>}}).keptForNotifications
const rememberShown = async (kept?: Kept) => (kept ?? await openKept()).put('/show', Response.json({show: shownInNotifications(), ...(showsOnlyCertain() && {onlyCertain: true}), ...(isApple() && {opensAddress: true})}))

/** Of `NotificationLook`, what the service worker goes by. */
export interface KnownLook {
  show?: 'name' | 'nothing'
  silent?: boolean
  title?: string
}
/** From the least on, as in public/sw.js. */
const SAYS: readonly unknown[] = ['nothing', 'name', 'message'] satisfies Shown[]
/** How much of a room somebody still wants to be told about, for the number in a notification's title. */
export interface KnownCounts {
  /** With its threads. */
  all: KnownCount
  room: KnownCount
  /** By thread. One that's missing has nothing. */
  threads: Record<string, KnownCount>
}
export interface KnownCount {
  left: number
  /** Messages that this number includes, the newest last. A push can come sooner than achat hears of its message, or later. */
  heard: readonly string[]
}
/** What a notification needs to know about a room. */
export interface KnownRoom {
  id: string
  name: string
  /** The other person in a direct chat. */
  personId: string | null
  encrypted: boolean | null
  /** How one's own extensions want it (notificationLooks.ts). */
  look: KnownLook | null
  /** The same by extension, for the next time. */
  looks: object
  /** Missing while achat hasn't heard from the server. */
  counts?: KnownCounts
}

/** Where that's kept. Opened before anything takes time: if signing out deletes it meanwhile, nothing written
 *  to this one comes back. */
export const openKept = (): Promise<Kept> => shared().make()
/** The same, but makes nothing where nobody has signed in. */
export const lookAtKept = (): Promise<Pick<Kept, 'match' | 'put'>> => shared().open()
export const forgetKept = (wanted?: () => boolean): Promise<void> => shared().forget(wanted)

/** All else is what the service worker noted about notifications (public/sw/notes.js), and what it knows of rooms, with their pictures. Whose that is
 *  changes only once it's gone, or nobody would go on with deleting it. */
const STAYS = ['/show', '/me']
/** Undefined if there's nothing, and null if it's broken. Rejects if it can't be read now, such as when an iPad has put achat to sleep in between:
 *  that must not pass for either, or what's there would be deleted. */
export const readKept = async (cache: Pick<Kept, 'match'>, path: string): Promise<unknown> => {
  const text = await (await cache.match(path))?.text()
  try {
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    return null
  }
}
const isSomebodyElses = async (cache: Kept, me: string): Promise<boolean> => {
  const before = await readKept(cache, '/me') as {id?: string} | null | undefined
  return before !== undefined && before?.id !== me
}

let turn: Promise<unknown> = Promise.resolve()
/** `make` can go on from the `looks` that were kept last, by room, so one is written after the other. `opened` is from before that. */
export const rememberRooms = <Room extends KnownRoom>(opened: Promise<Kept>, me: string, make: (before: () => Promise<Record<string, object | undefined>>) => Promise<readonly Room[]>): Promise<readonly Room[]> => {
  const mine = turn.then(async () => {
    const cache = await opened
    await rememberShown(cache)
    // Somebody else can sign in after the server ended a login, which erases nothing. The notes and rooms are the last person's.
    if (await isSomebodyElses(cache, me)) await Promise.all((await cache.keys()).filter(path => !STAYS.includes(path)).map(path => cache.delete(path)))
    await cache.put('/me', Response.json({id: me}))
    const rooms = await make(async () => {
      const kept = await readKept(cache, '/rooms') as Record<string, {looks?: object} | undefined> | null | undefined
      return Object.fromEntries(Object.entries(kept ?? {}).map(([id, room]) => [id, room?.looks]))
    })
    await cache.put('/rooms', Response.json(Object.fromEntries(rooms.map(({id, name, personId, encrypted, look, looks, counts}) =>
      [id, {name, person: personId, encrypted, ...(look && {look: {show: look.show, silent: look.silent, title: look.title}, looks}), counts}]))))
    return rooms
  })
  opened.catch(() => {})
  turn = mine.catch(() => {})
  return mine
}

/** Takes down those that say more of a room than its `look` wants by now. */
export const closeWhatSaysTooMuch = async (rooms: readonly Pick<KnownRoom, 'id' | 'look'>[]): Promise<void> => {
  const most = new Map(rooms.flatMap(({id, look}) => (look?.show ? [[id, SAYS.indexOf(look.show)]] : [])))
  if (most.size) await closeNotifications((_, data) => {
    const {roomId, show} = (data ?? {}) as {roomId?: string; show?: unknown}
    return SAYS.indexOf(show) > (most.get(roomId ?? '') ?? SAYS.length)
  })
}

/** Those for messages begin with a room's id (`tagOf` in public/sw.js). Reminders (reminderPush.ts) stay until they're dealt with. */
const isAboutMessages = (tag: string) => tag.startsWith('!')
/** Also a reminder that says who wrote or what. Then it has `show`, as a message has. */
const saysOfMessages = (tag: string, data: unknown) => isAboutMessages(tag) || (data as {show?: unknown} | null)?.show !== undefined

/** The tag of one about reactions (`reactionTag` in public/sw.js), with the room. */
const REACTIONS = /^(\S+) reactions( |$)/

export interface ReadRoom {
  id: string
  /** Then it's new until somebody has answered, though the server counts nothing there. */
  invited?: boolean
  unread: number
  unreadInRoom: number
  /** Null while it isn't known. */
  unreadReactions: readonly string[] | null
  /** Those with something to be told about. */
  threads: readonly string[]
}
/** Where something is unread, by the tag of its notification. */
export const unreadPlaces = (rooms: readonly ReadRoom[]): ReadonlySet<string> => new Set(rooms.flatMap(({id, invited, unread, unreadInRoom, unreadReactions, threads}) =>
  [...(unreadReactions ?? []).flatMap(about => [`${id} reactions`, `${id} reactions ${about}`]), ...(invited || unread > 0 || unreadReactions?.length ? [id] : []), ...(invited || unreadInRoom > 0 ? [`${id} room`] : []), ...threads.map(threadId => `${id} ${threadId}`)]))

/** Whether the browser ended the service worker while it was taking this one down (public/sw/onScreen.js). */
export const isLeaving = (data: unknown): boolean => (data as {isLeaving?: unknown} | null)?.isLeaving === true
const roomOf = (tag: string) => tag.split(' ')[0]
/** So long after a push, achat may not have heard of what it's about, also while somebody uses it. As in public/sw.js. */
const HEARS_MS = 10_000
/** What a notification is about, for `areRead` in src/chat/api.ts. */
interface Messages {roomId: string; threadId: string | null | undefined; eventIds: readonly string[]}
/**
 * Takes down notifications for rooms and threads with nothing left to read, wherever they were read. What's gone doesn't come back, so for messages
 * that takes more than a number, which can be too low: they `areRead` for certain. Reactions go by what's `unreadReactions`, and with `before` only
 * where something was unread by then: the app may not have heard yet of what others announce. Without it, because somebody is there, it has after a
 * while.
 *
 * Says whether to look again in a while: one couldn't go yet, or could have been shown again just as it was taken down.
 */
export const clearReadNotifications = async (rooms: readonly ReadRoom[], areRead: (messages: Messages) => Promise<boolean>, before?: ReadonlySet<string>): Promise<boolean> => {
  const unread = unreadPlaces(rooms)
  const known = new Set(rooms.map(({id}) => id))
  const unsure = new Set(rooms.flatMap(({id, unreadReactions}) => (unreadReactions === null ? [id] : [])))
  /** In a room that somebody has left, nobody can read it any more. */
  const needsProof = (tag: string) => !REACTIONS.test(tag) && known.has(roomOf(tag))
  const isRead = (tag: string) => !unread.has(tag) && (!before || before.has(tag) || needsProof(tag)) && !(REACTIONS.test(tag) && unsure.has(roomOf(tag)))
  const there = (await notificationsThere()).flatMap(({tag, data}) => (isAboutMessages(tag) ? [{tag, ...data as {arrived?: unknown; ids?: readonly unknown[]; threadId?: string | null; cameAt?: number} | null}] : []))
  const leaving = there.filter(isLeaving)
  const read = there.filter(({tag}) => isRead(tag))
  const [byList, toProve] = [true, false].map(is => read.filter(({tag}) => needsProof(tag) !== is))
  const now = Date.now() // which can have been set back
  const tooNew = before ? [] : byList.filter(({cameAt = -Infinity}) => now >= cameAt && now - cameAt < HEARS_MS)
  // Not with a message that has come since.
  const close = (these: typeof there) => closeNotifications((tag, data) => these.some(one => one.tag === tag && one.arrived === (data as {arrived?: unknown} | null)?.arrived))
  await Promise.all([close([...leaving, ...byList.filter(one => !tooNew.includes(one))]), ...toProve.map(async one => {
    const eventIds = (one.ids ?? [one.arrived]).filter(id => typeof id === 'string')
    if (await areRead({roomId: roomOf(one.tag), threadId: one.threadId, eventIds}).catch(() => false)) await close([one])
  })])
  return toProve.length > 0 || tooNew.length > 0
}
/** Takes down those about reactions in a room that somebody looks at. The server counts a reaction in a thread there, so nothing says for the room that it was seen. */
export const clearReactions = (roomId: string): Promise<void> => closeNotifications(tag => REACTIONS.exec(tag)?.[1] === roomId)
/** Has the service worker bring the numbers in titles in line with what `rememberRooms` kept. With `isSure`, because somebody is looking at
 *  achat, for all that's on the screen. Not in the places that they're `reading`. Only where a browser can change a notification without showing it to everyone again. */
export const countAgain = async (isSure: boolean, reading: readonly {roomId: string; threadId: string | null}[]): Promise<void> => {
  if ('renotify' in Notification.prototype) (await navigator.serviceWorker?.getRegistration())?.active?.postMessage({countAgain: {isSure, reading}})
}
/** On the app's icon. */
export const showUnreadCount = async (rooms: readonly {unread: number}[]): Promise<void> => {
  await navigator.setAppBadge?.(rooms.reduce((total, room) => total + room.unread, 0))
}

/** Leaves nothing about messages on the device or its screen. In this order: the service worker looks at what
 *  it may show once more after showing something. */
const wipe = async (wanted = () => true): Promise<void> => {
  try {
    await forgetKept(wanted)
  } finally {
    if (wanted()) await Promise.all([closeNotifications(saysOfMessages, wanted), showUnreadCount([])])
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
  forgotten++
  forget()
  const results = await Promise.allSettled([
    wipe(wanted),
    // Only this waits its turn: a change still running could otherwise save its result afterwards.
    exclusively(async () => {
      if (!wanted()) return
      forget()
      const release = async () => {
        if (await navigator.serviceWorker?.getRegistration() && wanted()) await releaseSubscription('messages', wanted)
      }
      // At the same time, because the service worker can take long to answer, and signing out doesn't wait for ever.
      throwFirst(await Promise.allSettled([wipe(wanted), release()]))
    }),
  ])
  throwFirst(results)
}
const throwFirst = (results: readonly PromiseSettledResult<unknown>[]): void => {
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

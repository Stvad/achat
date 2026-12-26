// Notifications about new messages, on this device. No UI framework, so it works under any interface.
import {
  askPermission, closeNotifications, exclusively, holdSubscription, newSubscription, onSubscriptionReplaced, pushManager, pushSupport, releaseSubscription,
} from './pushSubscription'

/** The part of the chat API this needs. */
export interface Registrar {
  session: string
  register(target: {endpoint: string; key: string; auth: string}): Promise<void>
  unregister(key: string): Promise<void>
  isRegistered(key: string): Promise<boolean>
}

export type MessagePushState =
  | {kind: 'unsupported' | 'on' | 'blocked'}
  /** `asked` once someone has answered, or been told what it needs. */
  | {kind: 'off' | 'needs-home-screen'; asked: boolean}
  /** Wanted, but it couldn't be set up again without the person's help. */
  | {kind: 'broken'}

interface Saved {
  wanted: boolean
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
const save = (saved: Saved) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  setState(readState())
}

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
  await registrar.register({endpoint: endpoint!, key, auth: keys!.auth})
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
  })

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

const NAMES = 'achat-room-names-v1'

/** The service worker names the room in a notification. The server never sends the name. */
export const rememberRoomNames = async (rooms: readonly {id: string; name: string}[]): Promise<void> => {
  const names = Object.fromEntries(rooms.map(({id, name}) => [id, name]))
  await (await caches.open(NAMES)).put('/room-names', new Response(JSON.stringify(names)))
}

/** Takes down notifications for rooms with nothing left to read, wherever they were read. */
export const clearReadNotifications = async (rooms: readonly {id: string; unread: number}[]): Promise<void> => {
  const unread = new Set(rooms.filter(room => room.unread > 0).map(room => room.id))
  // Those for messages carry a room's id. Reminders (reminderPush.ts) stay until they're dealt with.
  await closeNotifications(tag => tag.startsWith('!') && !unread.has(tag))
  await navigator.setAppBadge?.(rooms.reduce((total, room) => total + room.unread, 0))
}

/** For signing out: nothing about this account may keep reaching the device. The server may not
 *  have heard about it, for example offline, so this ends the subscription from this side. The
 *  one case left is a device in the delivery test, which keeps the subscription until that ends. */
export const forgetNotifications = async (): Promise<void> => {
  const forget = () => {
    localStorage.removeItem(STORAGE_KEY)
    setState(readState())
  }
  forget()
  const results = await Promise.allSettled([
    caches.delete(NAMES),
    clearReadNotifications([]),
    // Only this waits its turn: a change still running could otherwise save its result afterwards.
    exclusively(async () => {
      forget()
      if (await navigator.serviceWorker?.getRegistration()) await releaseSubscription('messages')
    }),
  ])
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

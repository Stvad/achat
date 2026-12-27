// This device's Web Push subscription. A browser gives an app only one, so everything that sends
// notifications shares it. Imports nothing, so it works under any interface.

export type PushSupport = 'ok' | 'unsupported' | 'needs-home-screen'

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isInstalled = (): boolean => (navigator as {standalone?: boolean}).standalone === true || matchMedia('(display-mode: standalone)').matches

export const pushSupport = (): PushSupport => {
  // First, because Safari on an iPhone has no push at all until the app is installed.
  if (isApple() && !isInstalled()) return 'needs-home-screen'
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'ok' : 'unsupported'
}

/** Call this directly from a tap, with nothing awaited before it: iOS only shows the
 *  permission question then. */
export const askPermission = async (): Promise<void> => {
  if (await Notification.requestPermission() !== 'granted')
    throw new Error('Notifications are blocked for achat. Allow them in the phone’s settings, then try again.')
}

let queue: Promise<unknown> = Promise.resolve()
/** Runs one change to the subscription at a time, so two users of it can't both replace it. */
export const exclusively = <T>(change: () => Promise<T>): Promise<T> => {
  const result = queue.then(change, change)
  queue = result.catch(() => {})
  return result
}

/** Without this check, `serviceWorker.ready` waits forever in a development build. */
export const pushManager = async (): Promise<PushManager> => {
  if (!(await navigator.serviceWorker.getRegistration())) throw new Error('The app isn’t fully installed yet. Reload and try again.')
  return (await navigator.serviceWorker.ready).pushManager
}

const listeners = new Set<() => void>()
/** Calls back after the subscription was replaced, so its other users can pass on the new one. */
export const onSubscriptionReplaced = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const newSubscription = async (manager: PushManager): Promise<PushSubscription> => {
  const response = await fetch('/push/key', {signal: AbortSignal.timeout(15_000)}) // others are waiting in `exclusively`
  if (!response.ok) throw new Error(`The server answered ${response.status}. Try again later.`)
  const {publicKey} = await response.json() as {publicKey: string}
  const subscription = await manager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey})
  listeners.forEach(listener => listener())
  return subscription
}

type User = 'messages' | 'test'
const USERS_KEY = 'achat.push-users'
const users = (): User[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(USERS_KEY) ?? '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}
const others = (user: User) => users().filter(other => other !== user)

export const holdSubscription = (user: User): void => localStorage.setItem(USERS_KEY, JSON.stringify([...others(user), user]))

/** Ends the subscription only when nothing else needs it, and while that's still wanted. */
export const releaseSubscription = async (user: User, wanted = () => true): Promise<void> => {
  const left = others(user)
  localStorage.setItem(USERS_KEY, JSON.stringify(left))
  if (left.length || pushSupport() !== 'ok') return
  const subscription = await (await pushManager()).getSubscription()
  if (wanted()) await subscription?.unsubscribe()
}

/** Takes down the notifications on screen that this says yes to. `data` is what the service worker noted with them. */
export const closeNotifications = async (matches: (tag: string, data: unknown) => boolean, wanted = () => true): Promise<void> => {
  // Safari on an iPhone has no `getNotifications` until the app is installed.
  const shown = await (await navigator.serviceWorker?.getRegistration())?.getNotifications?.() ?? []
  if (!wanted()) return
  shown.filter(({tag, data}) => matches(tag, data)).forEach(notification => notification.close())
}

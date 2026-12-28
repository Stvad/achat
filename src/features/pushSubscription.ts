// This device's Web Push subscription. A browser gives an app only one, so everything that sends
// notifications shares it. Imports only what goes with it, so it works under any interface.
import {blocked, noPushService, noServer, PushTrouble} from './pushTrouble'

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
  const answer = await Notification.requestPermission()
  if (answer === 'default') throw new PushTrouble('achat may not notify you yet. Try again, and when your browser asks, choose “Allow”.')
  if (answer !== 'granted') throw blocked()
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
  if (!(await navigator.serviceWorker.getRegistration())) throw new PushTrouble('The app isn’t fully installed yet. Reload and try again.')
  return (await navigator.serviceWorker.ready).pushManager
}

const listeners = new Set<() => void>()
/** Calls back after the subscription was replaced, so its other users can pass on the new one. */
export const onSubscriptionReplaced = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const serverKey = async (): Promise<string> => {
  try {
    const response = await fetch('/push/key', {signal: AbortSignal.timeout(15_000)}) // others are waiting in `exclusively`
    if (!response.ok) throw new Error(`The server answered ${response.status}`)
    return (await response.json() as {publicKey: string}).publicKey
  } catch (error) {
    throw noServer(error)
  }
}

const isNamed = (error: unknown, name: string) => error instanceof DOMException && error.name === name
/** Google Play services answer within 30 seconds or not at all. */
const LONGEST_MS = 45_000
const AGAIN_AFTER_MS = 2000

/** Tries once more by itself, because some failures pass. */
const subscribe = async (manager: PushManager, applicationServerKey: string): Promise<PushSubscription> => {
  const options = {userVisibleOnly: true, applicationServerKey}
  try {
    return await manager.subscribe(options)
  } catch (error) {
    if (isNamed(error, 'NotAllowedError')) throw error
    // There's one with another key.
    if (isNamed(error, 'InvalidStateError')) await (await manager.getSubscription())?.unsubscribe()
    await new Promise(resolve => setTimeout(resolve, AGAIN_AFTER_MS))
    return manager.subscribe(options)
  }
}

export const newSubscription = async (manager: PushManager): Promise<PushSubscription> => {
  const key = await serverKey()
  let timer: ReturnType<typeof setTimeout>
  // Some browsers never answer, and others are waiting in `exclusively`, signing out among them.
  const tooLong = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The browser didn’t answer in time')), LONGEST_MS) })
  const subscription = await Promise.race([subscribe(manager, key), tooLong])
    .catch(error => { throw isNamed(error, 'NotAllowedError') ? blocked(error) : noPushService(error) })
    .finally(() => clearTimeout(timer))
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

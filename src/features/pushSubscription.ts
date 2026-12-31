// This device's Web Push subscription. A browser gives an app only one, so everything that sends
// notifications shares it. Imports only what goes with it, so it works under any interface.
import {blocked, isApple, noPushService, noServer, PushTrouble} from './pushTrouble'

export type PushSupport = 'ok' | 'unsupported' | 'needs-home-screen'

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
  if (answer === 'default') throw new PushTrouble({words: 'achat may not notify you yet. Try again, and when your browser asks, choose “Allow”.'})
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
  if (!(await navigator.serviceWorker.getRegistration())) throw new PushTrouble({words: 'The app isn’t fully installed yet. Reload and try again.'})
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

/** Rejects with `message` if that takes longer. The work itself isn't stopped. */
export const inTime = <T>(ms: number, work: Promise<T>, message: string): Promise<T> => new Promise((resolve, reject) => {
  const limit = setTimeout(() => reject(new Error(message)), ms)
  work.then(resolve, reject).finally(() => clearTimeout(limit))
})

/** Google Play services answer within 30 seconds, and some browsers never do. Others are waiting in `exclusively`. */
const LONGEST_MS = 40_000
/** What fails sooner may only be passing. */
const SOON_MS = 5000
const AGAIN_AFTER_MS = 2000

const subscribe = (manager: PushManager, applicationServerKey: string): Promise<PushSubscription> => {
  const subscribed = manager.subscribe({userVisibleOnly: true, applicationServerKey})
  // Also of one that comes too late: it's the one that notifications have to go to from then on.
  subscribed.then(() => listeners.forEach(listener => listener()), () => {})
  return inTime(LONGEST_MS, subscribed, 'The browser didn’t answer')
}

const isRefusal = (error: unknown) => error instanceof DOMException && error.name === 'NotAllowedError'

export const newSubscription = async (manager: PushManager): Promise<PushSubscription> => {
  const key = await serverKey()
  const from = Date.now()
  try {
    return await subscribe(manager, key).catch(async error => {
      if (isRefusal(error) || Date.now() - from > SOON_MS) throw error
      await new Promise(resolve => setTimeout(resolve, AGAIN_AFTER_MS))
      return subscribe(manager, key)
    })
  } catch (error) {
    throw isRefusal(error) ? blocked(String(error)) : noPushService(`${error} (after ${Math.round((Date.now() - from) / 1000)} s)`)
  }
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

/** For the service worker to hear of it, which may have to start first. An older version never answers. */
const HEARD_MS = 3000
/** For each of them. It may be busy with a message, for a few seconds at most. Signing out waits for both, and gives up on what takes ten seconds (src/engine/device.ts). */
const DONE_MS = 5000
/** Has the service worker take them down (`takeDownAll` in public/sw.js). False if it doesn't say that it did. */
const takeDown = (worker: ServiceWorker, which: readonly {tag: string; arrived: unknown}[]) => new Promise<boolean>(resolve => {
  const {port1, port2} = new MessageChannel()
  const end = (isDone: boolean) => {
    clearTimeout(limit)
    port1.close()
    resolve(isDone)
  }
  let limit = setTimeout(end, HEARD_MS, false)
  port1.onmessage = ({data}) => {
    if (data === 'done') return end(true)
    clearTimeout(limit)
    limit = setTimeout(end, DONE_MS, false)
  }
  try {
    worker.postMessage({takeDown: which}, [port2])
  } catch {
    end(false) // Safari throws if it has ended
  }
})

/** Safari on an iPhone has no `getNotifications` until the app is installed. */
export const notificationsThere = async (): Promise<readonly Notification[]> => await (await navigator.serviceWorker?.getRegistration())?.getNotifications?.() ?? []
/** Takes down the notifications on screen that this says yes to. `data` is what the service worker noted with them. It does that itself where it can:
 *  only it knows which ones are just being shown, and Chrome on Android leaves those behind (public/sw/onScreen.js). */
export const closeNotifications = async (matches: (tag: string, data: unknown) => boolean, wanted = () => true): Promise<void> => {
  const registration = await navigator.serviceWorker?.getRegistration()
  const find = async () => (await notificationsThere()).filter(({tag, data}) => matches(tag, data))
  const nameOf = ({tag, data}: Notification) => ({tag, arrived: (data as {arrived?: unknown} | null)?.arrived})
  const these = (await find()).map(nameOf)
  if (!wanted() || !these.length) return
  if (registration?.active && await takeDown(registration.active, these)) return
  const still = await find()
  if (!wanted()) return
  // Not a message that has come since: it has the same tag.
  still.filter(one => these.some(({tag, arrived}) => tag === one.tag && arrived === nameOf(one).arrived)).forEach(one => one.close())
}

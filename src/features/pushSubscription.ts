// This device's Web Push subscription. A browser gives an app only one, so everything that sends
// notifications shares it. Imports nothing, so it works under any interface.

export type PushSupport = 'ok' | 'unsupported' | 'needs-home-screen'

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isInstalled = () => (navigator as {standalone?: boolean}).standalone === true || matchMedia('(display-mode: standalone)').matches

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
/** Runs one change at a time, so that turning on, renewing and signing out can't overlap. */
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

export const newSubscription = async (manager: PushManager): Promise<PushSubscription> => {
  const response = await fetch('/push/key', {signal: AbortSignal.timeout(15_000)}) // others are waiting in `exclusively`
  if (!response.ok) throw new Error(`The server answered ${response.status}. Try again later.`)
  const {publicKey} = await response.json() as {publicKey: string}
  return manager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey})
}

export const endSubscription = async (): Promise<void> => {
  if (pushSupport() === 'ok') await (await (await pushManager()).getSubscription())?.unsubscribe()
}

/** Takes down the notifications on screen whose tag this says yes to. */
export const closeNotifications = async (matches: (tag: string) => boolean): Promise<void> => {
  // Safari on an iPhone has no `getNotifications` until the app is installed.
  const shown = await (await navigator.serviceWorker?.getRegistration())?.getNotifications?.() ?? []
  shown.filter(({tag}) => matches(tag)).forEach(notification => notification.close())
}

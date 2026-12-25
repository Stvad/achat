// This device's side of the notification delivery test (docs/roadmap.md, Notifications).
// Imports nothing, so it works under any interface.

export type PushTestState =
  | {kind: 'unsupported' | 'needs-home-screen' | 'off'}
  /** `working` is false when the subscription was lost and couldn't be replaced without a tap. */
  | {kind: 'on'; label: string; working: boolean}

interface Saved {
  deviceId: string
  /** Null while the test is off. The id is kept so turning it on again is the same device. */
  running: {label: string; endsAt: number} | null
}

const STORAGE_KEY = 'achat.push-test'

const load = (): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Saved | null
  } catch {
    return null
  }
}
const save = (saved: Saved) => localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isInstalled = () => (navigator as {standalone?: boolean}).standalone === true || matchMedia('(display-mode: standalone)').matches

export const currentState = (): PushTestState => {
  // First, because Safari on an iPhone has no push at all until the app is installed.
  if (isApple() && !isInstalled()) return {kind: 'needs-home-screen'}
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return {kind: 'unsupported'}
  const running = load()?.running
  return running ? {kind: 'on', label: running.label, working: Notification.permission === 'granted'} : {kind: 'off'}
}

const post = (path: string, body: object) =>
  fetch(`/push/test/${path}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})

const checked = async (response: Response): Promise<Response> => {
  if (response.ok) return response
  const {error} = await response.json().catch(() => ({})) as {error?: string}
  throw new Error(error ?? `The server answered ${response.status}. Try again later.`)
}

/** Without this check, `serviceWorker.ready` waits forever in a development build. */
const pushManager = async (): Promise<PushManager> => {
  if (!(await navigator.serviceWorker.getRegistration())) throw new Error('The app isn’t fully installed yet. Reload and try again.')
  return (await navigator.serviceWorker.ready).pushManager
}

const newSubscription = async (manager: PushManager): Promise<PushSubscription> => {
  const {publicKey} = await (await checked(await fetch('/push/key'))).json() as {publicKey: string}
  return manager.subscribe({userVisibleOnly: true, applicationServerKey: publicKey})
}

/** Tells the server about this device's subscription, getting a new one if there is none or
 *  the push service has dropped it. */
const enrol = async (manager: PushManager, deviceId: string, label: string, existing: PushSubscription | null) => {
  const send = (subscription: PushSubscription) => post('subscribe', {deviceId, label, subscription})
  const subscription = existing ?? await newSubscription(manager)
  let response = await send(subscription)
  if (response.status === 410) {
    await subscription.unsubscribe()
    response = await send(await newSubscription(manager))
  }
  const {endsAt} = await (await checked(response)).json() as {endsAt: number}
  save({deviceId, running: {label, endsAt}})
}

/** Call this directly from a tap, with nothing awaited before it: iOS only shows the
 *  permission question then. */
export const turnOn = async (label: string): Promise<PushTestState> => {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked for achat. Allow them in the phone’s settings, then try again.')
  const manager = await pushManager()
  await enrol(manager, load()?.deviceId ?? crypto.randomUUID(), label, await manager.getSubscription())
  return currentState()
}

/** The server hears first. Otherwise it would count the missing subscription as a loss. */
export const turnOff = async (): Promise<PushTestState> => {
  const saved = load()
  if (saved?.running) {
    await checked(await post('unsubscribe', {deviceId: saved.deviceId}))
    save({...saved, running: null})
    await (await (await pushManager()).getSubscription())?.unsubscribe()
  }
  return currentState()
}

/** Run at every app start. Finds out whether the subscription is still there, records it if
 *  not, and tries to get a new one. */
export const checkOnStart = async (): Promise<PushTestState> => {
  const saved = load()
  const state = currentState()
  if (!saved?.running || state.kind !== 'on') return state
  const manager = await pushManager()
  const {active} = await navigator.serviceWorker.ready
  active?.postMessage('send-push-reports')
  if (Date.now() >= saved.running.endsAt) return turnOff()
  const existing = await manager.getSubscription()
  if (!existing) await checked(await post('lost', {deviceId: saved.deviceId}))
  try {
    await enrol(manager, saved.deviceId, saved.running.label, existing)
    return currentState()
  } catch (error) {
    if (existing) throw error
    return {...state, working: false}
  }
}

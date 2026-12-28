// This device's side of the notification delivery test (docs/notification-test.md).
// No UI framework, so it works under any interface.
import {
  askPermission, exclusively, holdSubscription, newSubscription, pushManager, pushSupport, releaseSubscription,
} from './pushSubscription'
import {noServer, PushTrouble} from './pushTrouble'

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

export const currentState = (): PushTestState => {
  const support = pushSupport()
  if (support !== 'ok') return {kind: support}
  const running = load()?.running
  return running ? {kind: 'on', label: running.label, working: Notification.permission === 'granted'} : {kind: 'off'}
}

const post = (path: string, body: object) =>
  fetch(`/push/test/${path}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})

const checked = async (response: Response): Promise<Response> => {
  if (response.ok) return response
  const {error} = await response.json().catch(() => ({})) as {error?: string}
  throw error ? new PushTrouble({words: error}) : noServer(new Error(`The server answered ${response.status}`))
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
  holdSubscription('test')
  save({deviceId, running: {label, endsAt}})
}

/** Call this directly from a tap (see `askPermission`). */
export const turnOn = async (label: string): Promise<PushTestState> => {
  await askPermission()
  await exclusively(async () => {
    const manager = await pushManager()
    await enrol(manager, load()?.deviceId ?? crypto.randomUUID(), label, await manager.getSubscription())
  })
  return currentState()
}

/** The server hears first. Otherwise it would count the missing subscription as a loss. */
export const turnOff = (): Promise<PushTestState> => exclusively(leave)

const leave = async (): Promise<PushTestState> => {
  const saved = load()
  if (saved?.running) {
    await checked(await post('unsubscribe', {deviceId: saved.deviceId}))
    save({...saved, running: null})
    await releaseSubscription('test')
  }
  return currentState()
}

/** Run at every app start. Finds out whether the subscription is still there, records it if
 *  not, and tries to get a new one. */
export const checkOnStart = (): Promise<PushTestState> => exclusively(async () => {
  const saved = load()
  const state = currentState()
  if (!saved?.running || state.kind !== 'on') return state
  const manager = await pushManager()
  const {active} = await navigator.serviceWorker.ready
  active?.postMessage('send-push-reports')
  if (Date.now() >= saved.running.endsAt) return leave()
  const existing = await manager.getSubscription()
  if (!existing) await checked(await post('lost', {deviceId: saved.deviceId}))
  try {
    await enrol(manager, saved.deviceId, saved.running.label, existing)
    return currentState()
  } catch (error) {
    if (existing) throw error
    return {...state, working: false}
  }
})

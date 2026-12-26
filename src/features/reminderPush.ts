// Has our server wake this device when a reminder is due, even with achat closed. No UI framework, so
// it works under any interface. The server hears random ids and times (worker/reminders.ts); what a
// reminder is about stays in the browser's storage on this device, for the service worker.
import {messagePushState, registeredKey} from './messagePush'
import {closeNotifications, exclusively, pushManager} from './pushSubscription'

/** What this needs to know about a person's reminders. */
export interface PlannedReminders {
  /** From `ChatApi.reminders.version`. */
  id: string
  revision: number
  /** Soonest first. */
  reminders: readonly {
    id: string
    at: number
    roomId: string
    eventId: string
    /** Missing while the room hasn't loaded. */
    roomName?: string
  }[]
}

/** The part of the chat API this needs (`ChatApi.notifications`). */
export interface Homeserver {
  session: string
  registeredKeys(): Promise<string[]>
}

const DAY = 24 * 60 * 60 * 1000
/** As many as the server takes. The others get their turn at a later start. */
const MOST = 100

/** What the server was told. */
interface Told {
  list: string
  /** Where to send them. Missing if this device isn't to be woken, only others. */
  endpoint?: string
}
const STORAGE_KEY = 'achat.reminder-push'
const load = (): Told | null => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Told | null
  } catch {
    return null
  }
}

const post = async (path: string, body: object): Promise<Response> => {
  const response = await fetch(`/push/reminders/${path}`, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    keepalive: true, // people put the phone away right after setting one
  })
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  return response
}

const NOTES = 'achat-reminders-v1'
/** Before the name of a notification, which for messages is the room's id. Also in public/sw.js. */
const TAG = 'reminder:'

const saveNotes = async (reminders: PlannedReminders['reminders']) => {
  const notes = Object.fromEntries(reminders.map(({id, roomId, eventId, roomName}) => [id, {roomId, eventId, roomName}]))
  await (await caches.open(NOTES)).put('/reminders', new Response(JSON.stringify(notes)))
}

/**
 * Tells the server all of this person's reminders, those already due included, and to wake this device
 * for them. Null when there has never been one. Call it at every start and after every change: each
 * call says everything again, so one that got lost doesn't matter.
 *
 * A device with notifications off does so for the sake of the others. If there are none to wake, it
 * tells the server nothing.
 */
export const syncReminderPushes = (planned: PlannedReminders | null, homeserver: Homeserver, now: () => number = Date.now): Promise<void> =>
  exclusively(async () => {
    const reminders = planned?.reminders ?? []
    await saveNotes(reminders)
    const due = new Set(reminders.filter(({at}) => at <= now()).map(({id}) => TAG + id))
    await closeNotifications(tag => tag.startsWith(TAG) && !due.has(tag))
    const subscription = messagePushState().kind === 'on' ? (await (await pushManager()).getSubscription())?.toJSON() : undefined
    let told = load()
    if (told?.endpoint && (told.endpoint !== subscription?.endpoint || told.list !== planned?.id)) {
      await post('forget', told)
      localStorage.removeItem(STORAGE_KEY)
      told = null
    }
    if (!planned) return
    // Only once the homeserver has its key: another device would take it for one that was signed out.
    const own = subscription?.keys?.p256dh === registeredKey(homeserver.session) ? subscription : undefined
    if (!own && told?.list !== planned.id && !(await homeserver.registeredKeys()).length) return
    // First, because the server may hear it even if its answer gets lost.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({list: planned.id, endpoint: own?.endpoint ?? told?.endpoint} satisfies Told))
    // The server may still be about to send one that has just become due.
    const wanted = reminders.filter(({at}) => at > now() - DAY).slice(0, MOST).map(({id, at}) => ({id, at}))
    const answer = await post('sync', {list: planned.id, revision: planned.revision, reminders: wanted, subscription: own})
    const {devices} = await answer.json() as {devices: string[]}
    const left = await forgetSignedOut(planned.id, devices, own?.keys?.p256dh, homeserver)
    if (!own && !left) localStorage.removeItem(STORAGE_KEY)
  })

/** Nothing tells our server when a device is signed out from elsewhere, so the others do. `known` are
 *  the keys of those it wakes. Returns how many of them are left. */
const forgetSignedOut = async (list: string, known: string[], ownKey: string | undefined, homeserver: Homeserver): Promise<number> => {
  if (known.every(key => key === ownKey)) return known.length
  // Asked only after our server has answered: it hears of a key after the homeserver does, so one that's
  // missing now is gone, not new.
  const registered = await homeserver.registeredKeys()
  if (ownKey && !registered.includes(ownKey)) return known.length // then it isn't one to go by
  const gone = known.filter(key => !registered.includes(key))
  await Promise.all(gone.map(key => post('forget', {list, key})))
  return known.length - gone.length
}

/** For signing out. Only the end of the subscription keeps the server's reminders from arriving if it
 *  can't be told now. */
export const forgetReminderPushes = async (): Promise<void> => {
  const forget = async () => {
    const told = load()
    localStorage.removeItem(STORAGE_KEY)
    await Promise.all([caches.delete(NOTES), closeNotifications(tag => tag.startsWith(TAG))])
    return told
  }
  const before = await forget()
  // Again, because a change still running may only now have told the server, and saved its result.
  await exclusively(async () => {
    const devices = [before, await forget()].filter(told => told !== null).filter(told => told.endpoint)
    await Promise.all(devices.map(told => post('forget', told).catch(error => console.warn('The server still has this device’s reminders', error))))
  })
}

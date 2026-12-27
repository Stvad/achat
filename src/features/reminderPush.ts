// Has our server wake this person's devices when a reminder is due, even with achat closed. No UI framework, so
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

/** Where the server was told to send them. */
interface Told {
  list: string
  endpoint: string
}
const STORAGE_KEY = 'achat.reminder-push'
/** The id of the list that it was told about, from this device, as long as there may be a device to wake. */
const LIST_KEY = 'achat.reminder-push-list'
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

/** The engine waits for the homeserver without end, and what comes after waits in `exclusively`. */
const inTime = <T>(answer: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const limit = setTimeout(() => reject(new Error('The homeserver didn’t answer in time')), 15_000)
  answer.then(resolve, reject).finally(() => clearTimeout(limit))
})

const NOTES = 'achat-reminders-v1'
/** Before the name of a notification, which for messages is the room's id. Also in public/sw.js. */
const TAG = 'reminder:'

const toNotes = (reminders: PlannedReminders['reminders']) =>
  new Response(JSON.stringify(Object.fromEntries(reminders.map(({id, roomId, eventId, roomName}) => [id, {roomId, eventId, roomName}]))))

/** Goes up when this tab forgets them. */
let forgotten = 0

/**
 * Tells the server all of this person's reminders, those already due included, and to wake this device
 * for them. Null when there has never been one. Call it at every start and after every change: each
 * call says everything again, so one that got lost doesn't matter.
 *
 * A device with notifications off does so for the sake of the others. If there are none to wake, it
 * tells the server nothing.
 *
 * It stops once this tab forgets them: whatever it still did would stay, or, in a tab that was frozen, be done to the
 * next login's.
 */
export const syncReminderPushes = (planned: PlannedReminders | null, homeserver: Homeserver, now: () => number = Date.now): Promise<void> => {
  const before = forgotten
  const isOver = () => forgotten !== before
  return exclusively(async () => {
    const reminders = planned?.reminders ?? []
    const notes = await caches.open(NOTES)
    if (isOver()) return
    await notes.put('/reminders', toNotes(reminders))
    const due = new Set(reminders.filter(({at}) => at <= now()).map(({id}) => TAG + id))
    await closeNotifications(tag => tag.startsWith(TAG) && !due.has(tag), () => !isOver())
    const subscription = messagePushState().kind === 'on' ? (await (await pushManager()).getSubscription())?.toJSON() : undefined
    if (isOver()) return
    const told = load()
    if (told && (told.endpoint !== subscription?.endpoint || told.list !== planned?.id)) {
      await post('forget', told)
      if (isOver()) return
      localStorage.removeItem(STORAGE_KEY)
    }
    if (!planned) return
    const {id: list, revision} = planned
    const ownKey = registeredKey(homeserver.session)
    // Only once the homeserver has its key: another device would take it for one that was signed out.
    const own = ownKey && subscription?.keys?.p256dh === ownKey ? subscription : undefined
    const others = async () => {
      const keys = await inTime(homeserver.registeredKeys())
      if (own && !keys.includes(ownKey!)) throw new Error('The homeserver doesn’t list this device, so its list isn’t one to go by')
      return keys.filter(key => key !== ownKey)
    }
    if (!own && localStorage.getItem(LIST_KEY) !== list && !(await others()).length) return
    if (isOver()) return
    // First, because the server may hear it even if its answer gets lost.
    if (own) localStorage.setItem(STORAGE_KEY, JSON.stringify({list, endpoint: own.endpoint!} satisfies Told))
    localStorage.setItem(LIST_KEY, list)
    // The server may still be about to send one that has just become due.
    const wanted = reminders.filter(({at}) => at > now() - DAY).slice(0, MOST).map(({id, at}) => ({id, at}))
    const answer = await post('sync', {list, revision, reminders: wanted, subscription: own})
    const {devices} = await answer.json() as {devices: string[]}
    if (own && devices.every(key => key === ownKey)) return

    // Nothing tells our server when a device is signed out from elsewhere, so the others do. They ask the
    // homeserver only now: our server hears of a key after the homeserver does, so one that's missing is
    // gone, not new.
    const left = await others()
    const gone = devices.filter(key => !left.includes(key) && !(own && key === ownKey))
    await Promise.all(gone.map(key => post('forget', {list, key})))
    if (!own && !left.length && !isOver()) localStorage.removeItem(LIST_KEY)
  })
}

/** For signing out. Only the end of the subscription keeps the server's reminders from arriving if it
 *  can't be told now. */
export const forgetReminderPushes = async (wanted: () => boolean): Promise<void> => {
  forgotten++
  const told = load()
  localStorage.removeItem(STORAGE_KEY)
  localStorage.removeItem(LIST_KEY)
  await Promise.all([
    caches.delete(NOTES), closeNotifications(tag => tag.startsWith(TAG), wanted),
    // Its turn comes after a change that may still be telling the server.
    told && exclusively(async () => {
      const now = load() // the next login's, which can be the same list and device
      if (now?.list === told.list && now.endpoint === told.endpoint) return
      await post('forget', told).catch(error => console.warn('The server still has this device’s reminders', error))
    }),
  ])
}

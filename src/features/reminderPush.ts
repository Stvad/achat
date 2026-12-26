// Has our server wake this device when a reminder is due, even with achat closed. No UI framework, so
// it works under any interface. The server hears a random id and a time (worker/reminders.ts); what the
// reminder is about stays in the browser's storage on this device, for the service worker.
import {messagePushState} from './messagePush'
import {exclusively, pushManager} from './pushSubscription'

/** What this needs to know about a reminder. */
export interface PlannedReminder {
  id: string
  at: number
  roomId: string
  eventId: string
  /** Missing while the room hasn’t loaded. */
  roomName?: string
}

interface Told {
  /** The subscription the server has for these. Null when this device isn't to be woken. */
  endpoint: string | null
  /** When each reminder is due, by id, as last heard here. */
  times: Record<string, number>
}

const STORAGE_KEY = 'achat.reminder-push'
const load = (): Told => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Told | null ?? {endpoint: null, times: {}}
  } catch {
    return {endpoint: null, times: {}}
  }
}
const save = (told: Told) => localStorage.setItem(STORAGE_KEY, JSON.stringify(told))

const post = async (path: string, body: object): Promise<void> => {
  const response = await fetch(`/push/reminders/${path}`, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
}

const NOTES = 'achat-reminders-v1'
/** Before the name of a notification, which for messages is the room's id. Also in public/sw.js. */
export const REMINDER_TAG = 'reminder:'

const saveNotes = async (reminders: readonly PlannedReminder[]) => {
  const notes = Object.fromEntries(reminders.map(({id, roomId, eventId, roomName}) => [id, {roomId, eventId, roomName}]))
  await (await caches.open(NOTES)).put('/reminders', new Response(JSON.stringify(notes)))
}

/** Takes down the notifications of reminders that aren't in this list. */
const closeOthers = async (reminders: readonly {id: string}[]) => {
  const kept = new Set(reminders.map(({id}) => REMINDER_TAG + id))
  const shown = await (await navigator.serviceWorker?.getRegistration())?.getNotifications() ?? []
  shown.filter(({tag}) => tag.startsWith(REMINDER_TAG) && !kept.has(tag)).forEach(notification => notification.close())
}

const subscriptionNow = async () => (messagePushState().kind === 'on' ? (await (await pushManager()).getSubscription())?.toJSON() ?? null : null)

/**
 * Brings the server up to date with this person's reminders, those already due included. Call it with
 * all of them at every start and whenever they or the notification settings change. If it fails, the
 * next call tells the server what it missed.
 *
 * A device that isn't to be woken still says when a reminder it knew was moved or removed, because
 * others may have asked to be woken for it. It doesn't mention any it has just learned about.
 */
export const syncReminderPushes = (reminders: readonly PlannedReminder[], now: () => number = Date.now): Promise<void> =>
  exclusively(async () => {
    if ('caches' in globalThis) await saveNotes(reminders)
    await closeOthers(reminders)
    const subscription = await subscriptionNow()
    const endpoint = subscription?.endpoint ?? null
    const told = load()
    if (told.endpoint && told.endpoint !== endpoint) {
      await post('forget', {endpoint: told.endpoint})
      save({...told, endpoint: null})
    }
    const isNew = endpoint !== null && told.endpoint !== endpoint
    const times = {...told.times}
    for (const {id, at} of reminders) {
      const known = times[id]
      const isAhead = at > now()
      if (known === undefined || isNew ? endpoint && isAhead : known !== at) {
        // Nobody has to be woken here for one that's already due.
        await post('set', {id, at, subscription: isAhead ? subscription : null})
      }
      times[id] = at
    }
    const left = new Set(reminders.map(({id}) => id))
    for (const id of Object.keys(times)) {
      if (left.has(id)) continue
      await post('cancel', {id})
      delete times[id]
    }
    save({endpoint, times})
  })

/** For signing out. Only the end of the subscription keeps the server's reminders from arriving if it
 *  can't be told now. */
export const forgetReminderPushes = async (): Promise<void> => {
  const {endpoint} = load()
  const forget = async () => {
    localStorage.removeItem(STORAGE_KEY)
    await Promise.all(['caches' in globalThis && caches.delete(NOTES), closeOthers([])])
  }
  await forget()
  await Promise.all([
    exclusively(forget), // again, because a change still running could have saved its result meanwhile
    endpoint && post('forget', {endpoint}).catch(error => console.warn('The server still has this device’s reminders', error)),
  ])
}

// Has our server wake this person's devices when a reminder is due, even with achat closed. No UI framework, so
// it works under any interface. The server hears random ids and times (worker/reminders.ts); what a
// reminder is about stays in the browser's storage on this device, for the service worker.
import {lookAtKept, messagePushState, openKept, registeredKey, shownInNotifications, showsOnlyCertain, type KnownLook} from './messagePush'
import {closeNotifications, exclusively, inTime, pushManager} from './pushSubscription'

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
    senderName: string
    text: string
    /** Why it may not be what its sender wrote. A `warning` is more than that nobody can check it. */
    trustIssue: {level: string} | null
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

/** Before the name of a notification, which for messages is the room's id. Also in public/sw.js. */
const TAG = 'reminder:'

/** Where versions before this left what reminders are about, in the browser's cache. An iPad can't see there what's new (public/sw/kept.js). */
const OLD_NOTES = 'achat-reminders-v1'
/** What the service worker goes by, by reminder: where it leads, and apart from that who wrote the message and what. */
const [PLACES, WORDS] = ['/reminders', '/reminded']
type Planned = PlannedReminders['reminders']
const byId = (reminders: Planned, about: (reminder: Planned[number]) => object) => Response.json(Object.fromEntries(reminders.map(one => [one.id, about(one)])))

/** The last ones that this tab heard of. None once it forgets them: if it was frozen meanwhile, what it opens can be the next login's. */
let last: Planned | null = null
/** Those with words that a notification may show. Not before it's known of the room whether an extension hides it. */
const tellable = (rooms: Record<string, {look?: KnownLook} | undefined>) => (last ?? []).filter(({roomId, text, trustIssue}) =>
  text !== '' && roomId in rooms && !rooms[roomId]?.look?.show && trustIssue?.level !== 'warning' && !(trustIssue && showsOnlyCertain()))
let writing: Promise<unknown> = Promise.resolve()
/** Leaves on this device what the reminders are about, for their notifications: nothing while those are off, and words only as far as they show them.
 *  Also for when that changes. */
export const rememberReminders = (): Promise<void> => {
  const isOn = messagePushState().kind === 'on'
  const opened = isOn ? openKept() : lookAtKept() // at once: if somebody signs out meanwhile, nothing gets to the next login
  opened.catch(() => {})
  const mine = writing.then(async () => {
    const kept = await opened
    const rooms = await (await kept.match('/rooms'))?.json().catch(() => null) as Parameters<typeof tellable>[0] | null
    if (!last) return
    await kept.put(WORDS, byId(isOn && shownInNotifications() === 'message' ? tellable(rooms ?? {}) : [], ({senderName, text, trustIssue}) => ({who: senderName, text, ...(trustIssue && {isUnsure: true})})))
    await kept.put(PLACES, byId((isOn && last) || [], ({roomId, eventId, roomName}) => ({roomId, eventId, roomName})))
    await caches.delete(OLD_NOTES)
  })
  writing = mine.catch(() => {})
  return mine
}
const forgetNotes = async (wanted: () => boolean) => {
  last = null
  const kept = await lookAtKept()
  if (wanted()) await Promise.all([WORDS, PLACES].map(path => kept.put(path, Response.json({}))))
}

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
  const reminders = planned?.reminders ?? []
  last = reminders
  const noted = rememberReminders().catch(error => console.warn('What the reminders are about isn’t there for their notifications', error))
  return exclusively(async () => {
    await noted
    if (isOver()) return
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
      // The engine waits for the homeserver without end, and what comes after waits in `exclusively`.
      const keys = await inTime(15_000, homeserver.registeredKeys(), 'The homeserver didn’t answer in time')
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
  const tellServer = async () => { if (told) await post('forget', told) }
  await Promise.all([
    // Signing out empties all of that anyway, and says so if it can't (`forgetNotifications`).
    forgetNotes(wanted).catch(error => console.warn('What the reminders are about may still be there', error)),
    caches.delete(OLD_NOTES), closeNotifications(tag => tag.startsWith(TAG), wanted),
    tellServer().catch(() => {}), // now, because somebody can close achat before its turn comes
    // Its turn comes after a change that may still be telling the server.
    told && exclusively(async () => {
      const now = load() // the next login's, which can be the same list and device
      if (now?.list === told.list && now.endpoint === told.endpoint) return
      await tellServer().catch(error => console.warn('The server still has this device’s reminders', error))
    }),
  ])
}

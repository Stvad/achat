// Wakes devices when a reminder is due (docs/decisions/0011-reminders.md). A row says when and which
// device, never what about, and is gone once it has been sent.
//
// Knowing a reminder's id is what lets someone move or cancel it. Only its owner's devices know it.
import type {Database} from './database'
import type {Answer} from './deliveryTest'
import {parseTarget, sendPush} from './webpush'

/** As in wrangler.jsonc. */
export const EVERY_MINUTE = '* * * * *'

const HOUR = 60 * 60 * 1000
const YEAR = 366 * 24 * HOUR
/** For the group's devices together. Anyone who finds the address can add some, so there's an end to it. */
const MOST = 5000
/** The free plan gives each run 10 ms of computing and 50 calls. The rest goes out a minute later. */
const AT_ONCE = 10
/** How long to go on after errors on the push service's side. */
const GIVE_UP_AFTER = 24 * HOUR

/** What the service worker receives (public/sw.js). */
export interface ReminderPush {
  type: 'reminder'
  id: string
}

type Body = Record<string, unknown>
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
const refuse = (status: number, error: string): Answer => ({status, body: {error}})
const DONE: Answer = {status: 204}

/** Sets when a reminder is due, for every device that has it, and adds this one if it gives its
 *  subscription. Without one nothing new is stored. */
export const setReminder = async (db: Database, {id, at, subscription}: Body, appOrigin: string, now: number): Promise<Answer> => {
  const target = subscription === null ? null : await parseTarget(subscription)
  if (!isId(id) || !Number.isSafeInteger(at) || (at as number) > now + YEAR || (subscription !== null && !target)) return refuse(400, 'That isn’t a valid reminder.')
  const dueAt = at as number
  await db.prepare('UPDATE reminders SET due_at = ? WHERE id = ?').bind(dueAt, id).run()
  if (!target) return DONE
  const {all} = (await db.prepare('SELECT COUNT(*) AS "all" FROM reminders').first<{all: number}>())!
  if (all >= MOST) return refuse(409, 'The server already has all the reminders it can take.')
  const {endpoint, keys: {p256dh, auth}} = target
  await db.prepare(`
    INSERT INTO reminders (id, endpoint, p256dh, auth, app_origin, due_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, app_origin = excluded.app_origin, due_at = excluded.due_at
  `).bind(id, endpoint, p256dh, auth, appOrigin, dueAt).run()
  return DONE
}

/** On every device. */
export const cancelReminder = async (db: Database, {id}: Body): Promise<Answer> => {
  if (!isId(id)) return refuse(400, 'That isn’t a reminder.')
  await db.prepare('DELETE FROM reminders WHERE id = ?').bind(id).run()
  return DONE
}

/** Everything for one device, which is no longer to be woken. */
export const forgetDevice = async (db: Database, {endpoint}: Body): Promise<Answer> => {
  if (typeof endpoint !== 'string') return refuse(400, 'That isn’t a device.')
  await db.prepare('DELETE FROM reminders WHERE endpoint = ?').bind(endpoint).run()
  return DONE
}

interface Row {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  app_origin: string
  due_at: number
}

const isGone = (status: number) => status === 404 || status === 410
const isWorthRetrying = (status: number) => status === 0 || status === 429 || status >= 500

export const sendDueReminders = async (db: Database, vapid: JsonWebKey, now: () => number = Date.now, fetcher?: typeof fetch): Promise<void> => {
  // Those that failed before come last, so they can't hold up the others.
  const {results} = await db.prepare('SELECT * FROM reminders WHERE due_at <= ? ORDER BY due_at DESC LIMIT ?').bind(now(), AT_ONCE).all<Row>()
  const outcomes = await Promise.allSettled(results.map(async ({id, endpoint, p256dh, auth, app_origin, due_at}) => {
    const push: ReminderPush = {type: 'reminder', id}
    const status = await sendPush({endpoint, keys: {p256dh, auth}}, JSON.stringify(push), {
      vapid, subject: app_origin, ttlSeconds: (7 * 24 * HOUR) / 1000, urgency: 'high', fetcher,
    })
    if (isGone(status)) await forgetDevice(db, {endpoint})
    else if (!isWorthRetrying(status) || due_at < now() - GIVE_UP_AFTER) {
      // Only as it was when read: it may have been moved to a later time while this was on its way.
      await db.prepare('DELETE FROM reminders WHERE id = ? AND endpoint = ? AND due_at = ?').bind(id, endpoint, due_at).run()
    }
  }))
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'Some reminders failed')
}

// Wakes devices when a reminder is due (docs/decisions/0011-reminders.md). It knows when and which
// device, never what about.
//
// Knowing a list's id is what lets someone change it. Only its owner's devices do.
import {DONE, isId, refuse, type Answer, type Body} from './answer'
import type {Database} from './database'
import {isGone, isWorthRetrying, parseTarget, sendPush} from './webpush'

/** As in wrangler.jsonc. */
export const EVERY_MINUTE = '* * * * *'

const DAY = 24 * 60 * 60 * 1000
/** Rows for the whole group. Anyone who finds the address can add some, so there's an end to it. */
const MOST = 1000
/** For one person. The app leaves out the latest (src/features/reminderPush.ts). */
const MOST_IN_LIST = 100
/** The free plan gives each run 10 ms of computing and 50 calls. The rest goes out a minute later. */
const AT_ONCE = 10

/** What the service worker receives (public/sw.js). */
export interface ReminderPush {
  type: 'reminder'
  id: string
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isReminder = (value: unknown): value is {id: string; at: number} => {
  const {id, at} = (value ?? {}) as {id?: unknown; at?: unknown}
  return isId(id) && isCount(at)
}

/**
 * Takes over a person's whole list, for all of their devices, and wakes this one from now on. The app
 * repeats it at every start and after every change, so nothing depends on any one of these arriving.
 *
 * A device can have an old list: it sends the one it knows before it has heard of newer changes.
 */
export const syncReminders = async (db: Database, {list, revision, reminders, subscription}: Body, appOrigin: string, now: number): Promise<Answer> => {
  const target = await parseTarget(subscription)
  if (!target || !isId(list) || !isCount(revision) || !Array.isArray(reminders) || reminders.length > MOST_IN_LIST || !reminders.every(isReminder))
    return refuse(400, 'Those aren’t valid reminders.')
  const {rows} = (await db.prepare('SELECT (SELECT COUNT(*) FROM reminders) + (SELECT COUNT(*) FROM reminder_devices) AS "rows"').first<{rows: number}>())!
  if (rows >= MOST) return refuse(409, 'The server already has all the reminders it can take.')

  const newest = await db.prepare('SELECT MAX(revision) AS revision FROM reminder_devices WHERE list = ?').bind(list).first<{revision: number | null}>()
  await db.prepare(`
    INSERT INTO reminder_devices (list, endpoint, p256dh, auth, app_origin, revision) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (list, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, app_origin = excluded.app_origin, revision = excluded.revision
  `).bind(list, target.endpoint, target.keys.p256dh, target.keys.auth, appOrigin, revision).run()
  if (revision < (newest?.revision ?? 0)) return DONE

  const all = JSON.stringify(reminders.map(({id, at}) => ({id, at})))
  await db.prepare('DELETE FROM reminders WHERE list = ? AND id NOT IN (SELECT value ->> \'id\' FROM json_each(?))').bind(list, all).run()
  await db.prepare(`
    UPDATE reminders SET due_at = value ->> 'at', tried_at = NULL FROM json_each(?)
    WHERE list = ? AND reminders.id = value ->> 'id' AND due_at <> value ->> 'at'
  `).bind(all, list).run()
  // Those already due have been sent, except for rows that are still here.
  await db.prepare(`
    INSERT OR IGNORE INTO reminders (list, id, endpoint, due_at)
    SELECT list, value ->> 'id', endpoint, value ->> 'at' FROM json_each(?), reminder_devices WHERE list = ? AND value ->> 'at' > ?
  `).bind(all, list, now).run()
  return DONE
}

const removeDevice = async (db: Database, list: string, endpoint: string) => {
  await db.prepare('DELETE FROM reminders WHERE list = ? AND endpoint = ?').bind(list, endpoint).run()
  await db.prepare('DELETE FROM reminder_devices WHERE list = ? AND endpoint = ?').bind(list, endpoint).run()
}

/** This device is no longer to be woken. */
export const forgetDevice = async (db: Database, {list, endpoint}: Body): Promise<Answer> => {
  if (!isId(list) || typeof endpoint !== 'string') return refuse(400, 'That isn’t a device.')
  await removeDevice(db, list, endpoint)
  return DONE
}

interface Due {
  list: string
  id: string
  endpoint: string
  due_at: number
  p256dh: string
  auth: string
  app_origin: string
}

export const sendDueReminders = async (db: Database, vapid: JsonWebKey, now: () => number = Date.now, fetcher?: typeof fetch): Promise<void> => {
  // Those that failed wait behind all others, so that trouble with a few doesn't hold up the rest.
  const {results} = await db.prepare('SELECT * FROM reminders JOIN reminder_devices USING (list, endpoint) WHERE due_at <= ? ORDER BY tried_at NULLS FIRST, due_at LIMIT ?')
    .bind(now(), AT_ONCE).all<Due>()
  const outcomes = await Promise.allSettled(results.map(async ({list, id, endpoint, due_at, p256dh, auth, app_origin}) => {
    const push: ReminderPush = {type: 'reminder', id}
    const status = await sendPush({endpoint, keys: {p256dh, auth}}, JSON.stringify(push), {
      vapid, subject: app_origin, ttlSeconds: (7 * DAY) / 1000, urgency: 'high', fetcher,
    })
    if (isGone(status)) return removeDevice(db, list, endpoint)
    const again = isWorthRetrying(status) && due_at > now() - DAY
    // Only as it was when read: it may have been moved to a later time while this was on its way.
    const row = 'WHERE list = ? AND id = ? AND endpoint = ? AND due_at = ?'
    if (again) await db.prepare(`UPDATE reminders SET tried_at = ? ${row}`).bind(now(), list, id, endpoint, due_at).run()
    else await db.prepare(`DELETE FROM reminders ${row}`).bind(list, id, endpoint, due_at).run()
  }))
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'Some reminders failed')
}

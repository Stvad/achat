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
 * Takes over a person's whole list, for all of their devices, and wakes this one from now on, unless it
 * sends no subscription: then nothing is kept of it. The app repeats it at every start and after every
 * change, so nothing depends on any one of these arriving. Answers with the push keys of all devices it wakes.
 *
 * A device can have an old list: it sends the one it knows before it has heard of newer changes.
 */
export const syncReminders = async (db: Database, {list, revision, reminders, subscription}: Body, appOrigin: string, now: number): Promise<Answer> => {
  const target = subscription === undefined ? undefined : await parseTarget(subscription)
  if (target === null || !isId(list) || !isCount(revision) || !Array.isArray(reminders) || reminders.length > MOST_IN_LIST || !reminders.every(isReminder))
    return refuse(400, 'Those aren’t valid reminders.')
  const {rows} = (await db.prepare('SELECT (SELECT COUNT(*) FROM reminders) + (SELECT COUNT(*) FROM reminder_devices) AS "rows"').first<{rows: number}>())!

  // In one go, because two devices' lists can arrive at once. All devices of a list have the same
  // revision here, the highest that any of them ever sent.
  const all = JSON.stringify(reminders.map(({id, at}) => ({id, at})))
  const isNewest = 'NOT EXISTS (SELECT 1 FROM reminder_devices WHERE list = ?1 AND revision > ?2)'
  const update = [
    db.prepare('UPDATE reminder_devices SET revision = ?2 WHERE list = ?1 AND revision < ?2').bind(list, revision),
    db.prepare(`DELETE FROM reminders WHERE list = ?1 AND id NOT IN (SELECT value ->> 'id' FROM json_each(?3)) AND ${isNewest}`).bind(list, revision, all),
    db.prepare(`
      UPDATE reminders SET due_at = value ->> 'at', tried_at = NULL FROM json_each(?3)
      WHERE list = ?1 AND reminders.id = value ->> 'id' AND due_at <> value ->> 'at' AND ${isNewest}
    `).bind(list, revision, all),
  ]
  // What was removed or moved must still count when nothing more fits.
  if (rows >= MOST) {
    await db.batch(update)
    return refuse(409, 'The server already has all the reminders it can take.')
  }
  await db.batch([
    ...update,
    ...(target ? [db.prepare(`
      INSERT INTO reminder_devices (list, revision, endpoint, p256dh, auth, app_origin)
      VALUES (?1, MAX(?2, COALESCE((SELECT MAX(revision) FROM reminder_devices WHERE list = ?1), 0)), ?3, ?4, ?5, ?6)
      ON CONFLICT (list, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, app_origin = excluded.app_origin
    `).bind(list, revision, target.endpoint, target.keys.p256dh, target.keys.auth, appOrigin)] : []),
    // Those already due have been sent, except for rows that are still here.
    db.prepare(`
      INSERT OR IGNORE INTO reminders (list, id, endpoint, due_at)
      SELECT list, value ->> 'id', endpoint, value ->> 'at' FROM json_each(?3), reminder_devices WHERE list = ?1 AND value ->> 'at' > ?4 AND ${isNewest}
    `).bind(list, revision, all, now),
  ])
  const {results} = await db.prepare('SELECT p256dh FROM reminder_devices WHERE list = ?').bind(list).all<{p256dh: string}>()
  return {status: 200, body: {devices: results.map(({p256dh}) => p256dh)}}
}

const removeDevice = (db: Database, list: string, endpointOrKey: string) => {
  const devices = 'FROM reminder_devices WHERE list = ?1 AND ?2 IN (endpoint, p256dh)'
  return db.batch([`DELETE FROM reminders WHERE list = ?1 AND endpoint IN (SELECT endpoint ${devices})`, `DELETE ${devices}`]
    .map(statement => db.prepare(statement).bind(list, endpointOrKey)))
}

/** This device is no longer to be woken. Others know it only by its push key, which also tells it from
 *  the same device with a new one. */
export const forgetDevice = async (db: Database, {list, endpoint, key}: Body): Promise<Answer> => {
  const device = endpoint ?? key
  if (!isId(list) || typeof device !== 'string') return refuse(400, 'That isn’t a device.')
  await removeDevice(db, list, device)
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

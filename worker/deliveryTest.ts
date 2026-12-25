// The two-week test of whether Web Push is dependable enough for a messenger
// (docs/roadmap.md, Notifications). Remove it, with its tables, once that's answered.
import type {Database} from './database'
import {parseTarget, sendPush} from './webpush'

const DAY = 24 * 60 * 60 * 1000
const TEST_LENGTH = 14 * DAY
const MAX_DEVICES = 20
const MAX_LABEL = 40

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

const parseLabel = (value: unknown): string | null => {
  const label = typeof value === 'string' ? value.trim() : ''
  return label && label.length <= MAX_LABEL && !/\p{C}/u.test(label) ? label : null
}

export interface Answer {
  status: number
  body?: object
}
const refuse = (status: number, error: string): Answer => ({status, body: {error}})
const DONE: Answer = {status: 204}

interface Device {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  app_origin: string
  ends_at: number
  stopped_at: number | null
  dead_at: number | null
}

const recordLoss = (db: Database, deviceId: string, kind: 'missing' | 'replaced' | 'refused', now: number) =>
  db.prepare('INSERT INTO push_test_losses (device_id, at, kind) VALUES (?, ?, ?)').bind(deviceId, now, kind).run()

const markDead = (db: Database, deviceId: string, now: number) =>
  db.prepare('UPDATE push_test_devices SET dead_at = ? WHERE id = ?').bind(now, deviceId).run()

const findDevice = (db: Database, deviceId: string) =>
  db.prepare('SELECT * FROM push_test_devices WHERE id = ?').bind(deviceId).first<Device>()

type Body = Record<string, unknown>

/** Turns the test on. The app also repeats it at every start, so the server notices a changed
 *  subscription and the app notices a dead one. */
export const subscribe = async (db: Database, body: Body, appOrigin: string, now: number): Promise<Answer> => {
  const {deviceId} = body
  const [label, target] = [parseLabel(body.label), await parseTarget(body.subscription)]
  if (!isId(deviceId) || !label || !target) return refuse(400, 'That isn’t a valid device name and subscription.')

  const known = await findDevice(db, deviceId)
  const running = !!known && known.stopped_at === null && known.ends_at > now
  if (!running) {
    // Anyone who finds the address can enrol, so old and abandoned devices must not hold a place.
    const row = await db.prepare('SELECT COUNT(*) AS devices FROM push_test_devices WHERE stopped_at IS NULL AND dead_at IS NULL AND ends_at > ?')
      .bind(now).first<{devices: number}>()
    if (row!.devices >= MAX_DEVICES) return refuse(409, 'The test already has all the devices it can take.')
  }
  if (running && known.dead_at !== null && known.endpoint === target.endpoint) return refuse(410, 'That subscription no longer works.')
  if (running && known.dead_at === null && known.endpoint !== target.endpoint) await recordLoss(db, deviceId, 'replaced', now)

  const endsAt = running ? known.ends_at : now + TEST_LENGTH
  await db.prepare(`
    INSERT INTO push_test_devices (id, label, endpoint, p256dh, auth, app_origin, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET label = excluded.label, endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
      app_origin = excluded.app_origin, ends_at = excluded.ends_at, stopped_at = NULL, dead_at = NULL
  `).bind(deviceId, label, target.endpoint, target.keys.p256dh, target.keys.auth, appOrigin, endsAt).run()
  return {status: 200, body: {endsAt}}
}

/** The app started and its subscription was gone. Reported before trying to get a new one,
 *  because that can fail and the loss is what the test is looking for. */
export const lost = async (db: Database, {deviceId}: Body, now: number): Promise<Answer> => {
  if (!isId(deviceId)) return refuse(400, 'That isn’t a device.')
  const device = await findDevice(db, deviceId)
  if (device && device.stopped_at === null && device.dead_at === null) {
    await recordLoss(db, deviceId, 'missing', now)
    await markDead(db, deviceId, now)
  }
  return DONE
}

export const unsubscribe = async (db: Database, {deviceId}: Body, now: number): Promise<Answer> => {
  if (!isId(deviceId)) return refuse(400, 'That isn’t a device.')
  await db.prepare('UPDATE push_test_devices SET stopped_at = ? WHERE id = ? AND stopped_at IS NULL').bind(now, deviceId).run()
  return DONE
}

/** `receivedAt` and `reportedAt` are both on the phone's clock, which may be wrong. Only the
 *  time between them is used. */
export const received = async (db: Database, {pingId, deviceId, receivedAt, reportedAt}: Body, now: number): Promise<Answer> => {
  if (!isId(pingId) || !isId(deviceId) || !Number.isSafeInteger(receivedAt) || !Number.isSafeInteger(reportedAt))
    return refuse(400, 'That isn’t a report.')
  const waited = Math.max(0, (reportedAt as number) - (receivedAt as number))
  await db.prepare('UPDATE push_test_pings SET received_at = ? WHERE id = ? AND device_id = ? AND received_at IS NULL')
    .bind(now - waited, pingId, deviceId).run()
  return DONE
}

const isGone = (status: number) => status === 404 || status === 410

export const sendPings = async (db: Database, vapid: JsonWebKey, now: () => number = Date.now, fetcher?: typeof fetch): Promise<void> => {
  const {results} = await db.prepare('SELECT * FROM push_test_devices WHERE stopped_at IS NULL AND dead_at IS NULL AND ends_at > ?')
    .bind(now()).all<Device>()
  const outcomes = await Promise.allSettled(results.map(async device => {
    const [pingId, sentAt] = [crypto.randomUUID(), now()]
    // Before sending, because the phone can report back before the push service answers us.
    await db.prepare('INSERT INTO push_test_pings (id, device_id, sent_at) VALUES (?, ?, ?)').bind(pingId, device.id, sentAt).run()
    const status = await sendPush(
      {endpoint: device.endpoint, keys: {p256dh: device.p256dh, auth: device.auth}},
      JSON.stringify({pingId, deviceId: device.id, sentAt}),
      {vapid, subject: device.app_origin, ttlSeconds: DAY / 1000, urgency: 'high', fetcher},
    )
    await db.prepare('UPDATE push_test_pings SET status = ? WHERE id = ?').bind(status, pingId).run()
    if (isGone(status)) {
      await recordLoss(db, device.id, 'refused', now())
      await markDead(db, device.id, now())
    }
  }))
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'Some pings failed')
}

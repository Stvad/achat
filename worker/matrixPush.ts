// The Matrix push gateway: homeservers call it when there's something to notify a device about
// (https://spec.matrix.org/latest/push-gateway-api/). It passes on that a message arrived, never
// what it says, and stores nothing: the subscription travels with every call.
//
// Anyone may call it, as with every push gateway. That gives them nothing unless they already
// hold a device's subscription, and `parseTarget` keeps it from calling anything but push services.
import {isGone, isWorthRetrying, parseTarget, sendPush} from './webpush.ts' // with its extension, because Node runs this file directly (scripts/push-test.mjs)

const WEEK = 7 * 24 * 60 * 60
const MAX_DEVICES = 10
const MAX_ID = 255

/** What the service worker receives (public/sw.js). */
export interface MessagePush {
  type: 'message'
  roomId: string
  eventId: string
  unread: number
}

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {})
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_ID

export const notify = async (
  body: Fields, vapid: JsonWebKey, appOrigin: string, fetcher?: typeof fetch,
): Promise<{status: number; body: {rejected: string[]}}> => {
  const {event_id: eventId, room_id: roomId, counts, devices} = fields(body.notification)
  if (!Array.isArray(devices) || devices.length > MAX_DEVICES) return {status: 400, body: {rejected: []}}
  // Without an event it's only a new unread count. iPhones require every push to show a
  // notification, so passing it on would announce a message that doesn't exist.
  if (!isId(eventId) || !isId(roomId)) return {status: 200, body: {rejected: []}}

  const {unread} = fields(counts)
  const message: MessagePush = {type: 'message', roomId, eventId, unread: Number.isSafeInteger(unread) ? unread as number : 1}
  const outcomes = await Promise.all(devices.map(async device => {
    const {pushkey, data} = fields(device)
    const {endpoint, auth} = fields(data)
    const target = await parseTarget({endpoint, keys: {p256dh: pushkey, auth}})
    const status = target && await sendPush(target, JSON.stringify(message), {
      // Not the homeserver's `prio`: Synapse calls an ordinary message in an unencrypted group low,
      // and a sleeping phone may hold anything below high until it wakes up.
      vapid, subject: appOrigin, ttlSeconds: WEEK, urgency: 'high', fetcher,
    })
    return {pushkey, status}
  }))
  // The homeserver forgets rejected devices, and calls again later after an error.
  const rejected = outcomes.flatMap(({pushkey, status}) => (typeof pushkey === 'string' && (status === null || isGone(status)) ? pushkey : []))
  return {status: outcomes.some(({status}) => status !== null && isWorthRetrying(status)) ? 502 : 200, body: {rejected}}
}

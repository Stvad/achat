// The Matrix push gateway: homeservers call it when there's something to notify a device about
// (https://spec.matrix.org/latest/push-gateway-api/). It passes on who wrote, where, and the message
// as the homeserver has it, which in an encrypted room only the device can read. The homeserver
// leaves these out for a device that doesn't want them (src/chat/notifications.ts). It stores
// nothing: the subscription travels with every call.
//
// Anyone may call it, as with every push gateway. That gives them nothing unless they already
// hold a device's subscription, and `parseTarget` keeps it from calling anything but push services.
import {isGone, isWorthRetrying, MAX_PAYLOAD, parseTarget, sendPush} from './webpush.ts' // with its extension, because Node runs this file directly (scripts/push-test.mjs)

const WEEK = 7 * 24 * 60 * 60
const MAX_DEVICES = 10
const MAX_ID = 255

/** What the service worker receives (public/sw.js). */
export interface MessagePush {
  type: 'message'
  roomId: string
  eventId: string
  unread: number
  /** When we sent it, for the device to note how long it was on its way. */
  sentAt: number
  /** The first message of the thread that it's in, or null if it's in the room itself. Missing if nobody says: the
   *  homeserver sent only ids, or it's a reaction, which names only its message. */
  threadId?: string | null
  sender?: {id: string; name?: string}
  /** Only what the homeserver calls it. The device may know a better name. */
  room?: string
  event?: {type: string; content: Fields}
}

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {})
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_ID
const MAX_NAME = 100
const MAX_TEXT = 500
const MAX_MENTIONS = 10
const cut = (value: unknown, length: number) => (typeof value === 'string' && value ? [...value.slice(0, 2 * length)].slice(0, length).join('') : undefined)
/** Between two words, and says so. The notification has no other way to know that there was more. */
const cutText = (value: unknown) => {
  const text = cut(value, MAX_TEXT)
  return text === undefined || text === value ? text : `${text.replace(/\s+\S{0,30}$/, '')}…`
}

/** Not encrypted, even if the message is, because the homeserver keeps count for each thread. */
const threadIn = (content: Fields): string | null => {
  const {rel_type, event_id: threadId} = fields(content['m.relates_to'])
  return rel_type === 'm.thread' && isId(threadId) && threadId.startsWith('$') ? threadId : null
}

const REACTION = 'm.reaction'
/** Whose message it's for (src/chat/reactionRule.ts). */
const REACTS_TO = 'dev.achat.reacts_to'

const mentionsIn = (content: Fields): Fields | undefined => {
  const {user_ids: all} = fields(content['m.mentions'])
  const userIds = Array.isArray(all) ? all.filter(isId).slice(0, MAX_MENTIONS) : []
  return userIds.length ? {user_ids: userIds} : undefined
}

/** All that's passed on of formatted text: that some of its words are hidden (`hidesWords` in public/sw/words.js). */
const HIDES_WORDS = '<span data-mx-spoiler>'

/** The parts of a message that public/sw.js and public/sw/ use. JSON leaves out those that are undefined. */
const partsOf = (type: string, content: Fields): Fields => {
  // Only that it is a reply, for taking the quote off its text.
  const relation = 'm.in_reply_to' in fields(content['m.relates_to']) ? {'m.in_reply_to': {}} : undefined
  if (type === 'm.room.encrypted') {
    const {algorithm, session_id, ciphertext} = content
    return {algorithm, session_id, ciphertext, 'm.relates_to': relation}
  }
  if (type === REACTION) {
    const {event_id: about, key} = fields(content['m.relates_to'])
    return {'m.relates_to': {event_id: isId(about) ? about : undefined, key: cut(key, MAX_NAME)}, [REACTS_TO]: isId(content[REACTS_TO]) ? content[REACTS_TO] : undefined}
  }
  const {msgtype, body, format, formatted_body: html, filename, membership} = content
  return {
    msgtype: cut(msgtype, MAX_NAME), body: cutText(body), format: cut(format, MAX_NAME), formatted_body: typeof html === 'string' && /data-mx-spoiler/i.test(html) ? HIDES_WORDS : undefined, filename: cutText(filename), membership: cut(membership, MAX_NAME),
    'm.relates_to': relation, 'm.mentions': mentionsIn(content), 'org.matrix.msc3245.voice': 'org.matrix.msc3245.voice' in content ? {} : undefined,
  }
}

/** As much as fits in a push. Who and where still help when the message itself is too long. */
const toPayload = (ids: MessagePush, {type, sender, content, sender_display_name: name, room_name: room}: Fields): string => {
  const placed: MessagePush = isId(type) && type !== REACTION ? {...ids, threadId: threadIn(fields(content))} : ids
  const named: MessagePush = {...placed, sender: isId(sender) ? {id: sender, name: cut(name, MAX_NAME)} : undefined, room: cut(room, MAX_NAME)}
  const event = isId(type) ? {type, content: partsOf(type, fields(content))} : undefined
  const whole: MessagePush = {...named, event}
  const toNobody: MessagePush = {...named, event: event && {...event, content: {...event.content, 'm.mentions': undefined}}}
  const fits = (payload: string) => new TextEncoder().encode(payload).length <= MAX_PAYLOAD
  return [whole, toNobody, named].map(push => JSON.stringify(push)).find(fits) ?? JSON.stringify(ids)
}

export const notify = async (
  body: Fields, vapid: JsonWebKey, appOrigin: string, fetcher?: typeof fetch,
): Promise<{status: number; body: {rejected: string[]}}> => {
  const notification = fields(body.notification)
  const {event_id: eventId, room_id: roomId, counts, devices} = notification
  if (!Array.isArray(devices) || devices.length > MAX_DEVICES) return {status: 400, body: {rejected: []}}
  // Without an event it's only a new unread count. iPhones require every push to show a
  // notification, so passing it on would announce a message that doesn't exist.
  if (!isId(eventId) || !isId(roomId)) return {status: 200, body: {rejected: []}}

  const {unread} = fields(counts)
  const payload = toPayload({type: 'message', roomId, eventId, unread: Number.isSafeInteger(unread) ? unread as number : 1, sentAt: Date.now()}, notification)
  const outcomes = await Promise.all(devices.map(async device => {
    const {pushkey, data} = fields(device)
    const {endpoint, auth} = fields(data)
    const target = await parseTarget({endpoint, keys: {p256dh: pushkey, auth}})
    const status = target && await sendPush(target, payload, {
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

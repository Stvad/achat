import type {Message} from '@/chat/api'

/** How far the account had read when that was last asked: `from` is the first unread message, and `upTo` the last before it.
 *  Without either, nothing that's there was read. */
export interface ReadTo {
  from: Message | null
  upTo: Message | null
}

/**
 * What somebody hasn't seen of a conversation is worked out each time from what's loaded and from this. So nothing here can
 * disagree with what they've read on another device, with a list that started over, or with a mention that was deleted.
 */
export interface Seen {
  /** The server's ids of what was on this screen. */
  shown: ReadonlySet<string>
  /** Those, and what they scrolled past too quickly for that. */
  passed: ReadonlySet<string>
  /** The newest message when they went to the end or wrote something. That says that all before it is done, except mentions. */
  doneTo: Message | null
  /** Null until it's known. */
  read: ReadTo | null
}
export const NOTHING_SEEN: Seen = {shown: new Set(), passed: new Set(), doneTo: null, read: null}

export const isSent = ({eventId}: Message) => eventId !== null
const isMention = ({highlighted, mine, eventId}: Message) => highlighted && !mine && eventId !== null
const indexOf = (messages: readonly Message[], known: Message | null) => (known ? messages.findIndex(({eventId}) => eventId === known.eventId) : -1)

/** `unreadFrom` is the server's id of the first unread message, or null if everything that's here has been read. Null if that
 *  message isn't here. */
export const readBefore = (messages: readonly Message[], unreadFrom: string | null): ReadTo | null => {
  const first = unreadFrom === null ? messages.length : messages.findIndex(({eventId}) => eventId === unreadFrom)
  return first < 0 ? null : {from: messages[first] ?? null, upTo: messages.slice(0, first).findLast(isSent) ?? null}
}

/** All that's here is unread, but not what's loaded later from before it. */
export const allUnread = (messages: readonly Message[]): ReadTo => ({from: messages.find(isSent) ?? null, upTo: null})

/** Where the messages begin that the account hasn't read. Null if there may be more of them before what's loaded, as when the
 *  list has started over with the newest. */
const beginOf = (messages: readonly Message[], {from, upTo}: ReadTo): number | null => {
  const [first, last] = [indexOf(messages, from), indexOf(messages, upTo)]
  if (first >= 0) return first
  if (last >= 0) return last + 1
  // Both can have been deleted.
  const known = from ?? upTo
  const oldest = messages.find(isSent)
  if (!known || !oldest) return 0
  if (oldest.sentAt > known.sentAt) return null
  return messages.findLastIndex(({sentAt}) => (from ? sentAt < from.sentAt : sentAt <= known.sentAt)) + 1
}
/** Whether what's unread can be told of messages that came or were loaded since. Not if there were none before. */
export const isKnownIn = (messages: readonly Message[], {read}: Seen) => read !== null && (read.from ?? read.upTo) !== null && beginOf(messages, read) !== null
export const isTooFarBack = (messages: readonly Message[], {read}: Seen) => read !== null && beginOf(messages, read) === null

/** When the last message was sent that's known to be read, for who goes on reading from there. Null for somebody who may have
 *  jumped past unread ones: neither the first of these nor the one before it was on the screen. */
export const readingFrom = ({shown, read}: Seen): number | null => {
  if (!read) return null
  const {from, upTo} = read
  const wasThere = !from || [from, upTo].some(one => one !== null && shown.has(one.eventId!))
  return !wasThere ? null : upTo ? upTo.sentAt : from ? from.sentAt - 1 : null
}

const withMore = (known: ReadonlySet<string>, messages: readonly Message[]) => {
  const more = messages.flatMap(({eventId}) => (eventId !== null && !known.has(eventId) ? [eventId] : []))
  return more.length ? new Set([...known, ...more]) : known
}
/** The messages from `first` to `last` are on the screen, and those from `since` to `until` were passed on the way there. */
export const look = (messages: readonly Message[], seen: Seen, first: number, last: number, [since, until] = [first, last]): Seen => {
  const [shown, passed] = [withMore(seen.shown, messages.slice(first, last + 1)), withMore(seen.passed, messages.slice(since, until + 1))]
  return shown === seen.shown && passed === seen.passed ? seen : {...seen, shown, passed}
}

const isMissed = ({shown}: Seen) => (message: Message) => isMention(message) && !shown.has(message.eventId!)

/** `below` are those of others that nobody has got to, here or elsewhere, and `mentions` all that they haven't seen, in order. */
export const unseenIn = (messages: readonly Message[], seen: Seen): {below: readonly Message[]; mentions: readonly Message[]; skipped: readonly Message[]} => {
  const unread = seen.read ? messages.slice(beginOf(messages, seen.read) ?? 0) : []
  const below = unread.slice(unread.findLastIndex(({eventId}) => eventId !== null && seen.shown.has(eventId)) + 1).filter(({mine}) => !mine)
  // Extensions get these, too.
  return {below: Object.freeze(below), mentions: Object.freeze(unread.filter(isMissed(seen))), skipped: Object.freeze(skippedIn(messages, seen))}
}

const lastPassed = (messages: readonly Message[], {passed}: Seen) => messages.findLastIndex(({eventId}) => eventId !== null && passed.has(eventId))
/** The unread ones of others that they jumped over: they've been further down, but not there. */
export const skippedIn = (messages: readonly Message[], seen: Seen): readonly Message[] => {
  const begin = seen.read && beginOf(messages, seen.read)
  if (begin === null) return []
  const done = seen.doneTo && beginOf(messages, {from: null, upTo: seen.doneTo})
  return messages.slice(Math.max(begin, done ?? 0), lastPassed(messages, seen) + 1).filter(({eventId, mine}) => !mine && eventId !== null && !seen.passed.has(eventId))
}

/** How many of the messages may count as read: none from one on that they jumped over or a mention that they haven't seen, and none
 *  at all while there may be one before what's loaded. */
export const readable = (messages: readonly Message[], seen: Seen): number => {
  const begin = seen.read && beginOf(messages, seen.read)
  if (begin === null) return 0
  const [skipped] = skippedIn(messages, seen)
  const missed = messages.findIndex((message, i) => i >= begin && (message === skipped || isMissed(seen)(message)))
  return missed < 0 ? messages.length : missed
}
/** Up to where they have been, of these. What they jumped over before that can have been read since. */
export const furthest = (messages: readonly Message[], seen: Seen): number => lastPassed(messages, seen) + 1

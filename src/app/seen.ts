import type {Message} from '@/chat/api'

/** What somebody has seen of a conversation since they opened it. */
export interface Seen {
  /** The last message they've got to, or the last one from before what's new. Only one that the server has: others change their
   *  place and time. Null if there's none. */
  upTo: Message | null
  /** Mentions of them before that one which were never on the screen, because they jumped past, or weren't looking. */
  passed: readonly Message[]
}

const isMention = ({highlighted, mine, eventId}: Message) => highlighted && !mine && eventId !== null
const isSent = ({eventId}: Message) => eventId !== null
/** Where that message is. If it's gone, where it was. */
const indexOf = (messages: readonly Message[], known: Message | null): number => {
  if (!known) return -1
  const at = messages.findLastIndex(({eventId}) => eventId === known.eventId)
  return at < 0 ? messages.findLastIndex(({sentAt}) => sentAt <= known.sentAt) : at
}
const lastSent = (messages: readonly Message[], upTo: number) => messages.slice(0, upTo + 1).findLast(isSent) ?? null

/** As they are now. One can have been deleted, or changed so that it's no mention any more. If the list has started over and
 *  doesn't go back that far, it's still one. */
const still = (messages: readonly Message[], passed: readonly Message[]): readonly Message[] => {
  if (!passed.length) return passed
  const oldest = messages.find(isSent)
  return passed.flatMap(one => {
    const now = messages.find(({eventId}) => eventId === one.eventId)
    return now ? (isMention(now) ? [now] : []) : !oldest || oldest.sentAt > one.sentAt ? [one] : []
  })
}

/** `unreadFrom` is the server's id of the first unread message. Without one, everything that's here has been read. */
export const beginAt = (messages: readonly Message[], unreadFrom: string | null, passed: Seen['passed'] = []): Seen => {
  const first = unreadFrom === null ? -1 : messages.findIndex(({eventId}) => eventId === unreadFrom)
  return {upTo: lastSent(messages, (first < 0 ? messages.length : first) - 1), passed}
}

/** The messages from `first` to `last` are on the screen. */
export const look = (messages: readonly Message[], seen: Seen, first: number, last: number): Seen => {
  const before = indexOf(messages, seen.upTo)
  const shown = new Set(messages.slice(first, last + 1).map(({eventId}) => eventId))
  const skipped = messages.slice(before + 1, Math.max(0, first)).filter(isMention)
  const passed = [...still(messages, seen.passed).filter(({eventId}) => !shown.has(eventId)), ...skipped]
  const isSame = passed.length === seen.passed.length && passed.every((one, i) => one === seen.passed[i])
  const upTo = last > before ? lastSent(messages, last) ?? seen.upTo : seen.upTo
  return isSame && upTo === seen.upTo ? seen : {upTo, passed: isSame ? seen.passed : passed}
}

/** `below` are those of others that nobody has got to, and `mentions` all that they haven't seen, in order. */
export const unseenIn = (messages: readonly Message[], {upTo, passed}: Seen): {below: readonly Message[]; mentions: readonly Message[]} => {
  const below = messages.slice(indexOf(messages, upTo) + 1).filter(({mine}) => !mine)
  // Extensions get these, too.
  return {below: Object.freeze(below), mentions: Object.freeze([...still(messages, passed), ...below.filter(isMention)])}
}

/** How many of the messages may count as read: none from a mention on that they went past. */
export const readable = (messages: readonly Message[], {passed}: Seen): number =>
  Math.min(messages.length, ...still(messages, passed).map(one => Math.max(0, messages.indexOf(one))))

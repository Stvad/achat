import type {Message} from '@/chat/api'

type Known = Pick<Message, 'eventId' | 'sentAt'>
/** What somebody has seen of a conversation since they opened it. */
export interface Seen {
  /** The last message they've got to, or the last one from before what's new. Null if there's none. */
  upTo: Known | null
  /** Mentions of them before that one which were never on the screen, because they jumped past, or weren't looking. */
  passed: readonly string[]
}

const isMention = ({highlighted, mine, eventId}: Message) => highlighted && !mine && eventId !== null
/** Where that message is. If it's gone, where it was. */
const indexOf = (messages: readonly Message[], known: Known | null): number => {
  if (!known) return -1
  const at = known.eventId === null ? -1 : messages.findLastIndex(({eventId}) => eventId === known.eventId)
  return at < 0 ? messages.findLastIndex(({sentAt}) => sentAt <= known.sentAt) : at
}

/** `unreadFrom` is the server's id of the first unread message. Without one, everything that's here has been read. */
export const beginAt = (messages: readonly Message[], unreadFrom: string | null, passed: Seen['passed'] = []): Seen => {
  const first = unreadFrom === null ? -1 : messages.findIndex(({eventId}) => eventId === unreadFrom)
  return {upTo: messages[(first < 0 ? messages.length : first) - 1] ?? null, passed}
}

/** The messages from `first` to `last` are on the screen. */
export const look = (messages: readonly Message[], seen: Seen, first: number, last: number): Seen => {
  const before = indexOf(messages, seen.upTo)
  const shown = new Set(messages.slice(first, last + 1).map(({eventId}) => eventId))
  const skipped = messages.slice(before + 1, Math.max(0, first)).filter(isMention).map(({eventId}) => eventId!)
  const passed = [...seen.passed.filter(id => !shown.has(id)), ...skipped]
  if (last <= before && passed.length === seen.passed.length) return seen
  return {upTo: last > before ? messages[last] : seen.upTo, passed}
}

/** `below` are those of others that nobody has got to, and `mentions` all that they haven't seen, in order. */
export const unseenIn = (messages: readonly Message[], {upTo, passed}: Seen): {below: readonly Message[]; mentions: readonly Message[]} => {
  const after = indexOf(messages, upTo) + 1
  const below = messages.slice(after).filter(({mine}) => !mine)
  return {below, mentions: [...passed.length ? messages.slice(0, after).filter(({eventId}) => eventId !== null && passed.includes(eventId)) : [], ...below.filter(isMention)]}
}

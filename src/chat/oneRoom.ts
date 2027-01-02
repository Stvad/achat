import type {ChatApi} from './api'
import {handOut, isHandedOut, isKnownPicture} from './handedOut'

/** What an extension of a room gets of the chat. The names and arguments are those of `ChatApi`, so the same
 *  code works for a person's own extension, which has all of it. */
export type RoomChat = Pick<ChatApi, 'subscribe' | 'version' | 'ready' | 'rooms' | 'room' | 'messages' | 'happenings' | 'sendText' | 'media' | 'values'> & {
  reactions: Pick<ChatApi['reactions'], 'canReact' | 'toggle'>
  people: Pick<ChatApi['people'], 'me' | 'inRoom' | 'watch'>
}

/** What an extension may not have of the chat. It's a mistake in its code, or more than it's for. */
export class Refusal extends Error {}

const wholes = new WeakMap<object, ChatApi>()
/** What was limited by `onlyByTap`, and with what. */
const limits = new WeakMap<object, {chat: ChatApi | RoomChat; pass: Pass}>()

/** By the whole chat, and by the rooms. */
const limited = new WeakMap<ChatApi, Map<string, ChatApi>>()
const roomChats = new WeakMap<ChatApi, RoomChat>()

/**
 * The chat with only one room in it. Code that runs in the page can get around this, so it's no protection.
 * It keeps an extension from reaching further by mistake, and is what a sandbox would hand on.
 */
export const onlyRoom = (chat: ChatApi, roomId: string): RoomChat => {
  const all = onlyRooms(chat, [roomId])
  const known = roomChats.get(all)
  if (known) return known
  const {subscribe, version, ready, rooms, room, messages, happenings, sendText, media, values, reactions: {canReact, toggle}, people: {me, inRoom, watch}} = all
  const only: RoomChat = {subscribe, version, ready, rooms, room, messages, happenings, sendText, media, values, reactions: {canReact, toggle}, people: {me, inRoom, watch}}
  roomChats.set(all, only)
  wholes.set(only, chat)
  return only
}

/**
 * `open`: at any time. `message`: the same, but only for a message that the chat gave out, and `picture` for one that's in
 * the chats. The homeserver gets files from whatever server is named, so with any other address something could be told to
 * that server. `tap`: only in what a person started. `closed`: never.
 */
type Access = 'open' | 'message' | 'picture' | 'tap' | 'closed'
type AccessTo<Part> = Access | (Part extends (...given: never[]) => unknown ? never : {readonly [Name in keyof Part]-?: Part[Name] extends (...given: never[]) => unknown ? Access : AccessTo<Part[Name]>})

/**
 * What an extension may have of the chat. What isn't in here doesn't exist for it, and a type error says so for anything
 * new: it's closed until somebody decides. Reading is open. What changes something, what others see, and asking about any
 * address needs a tap. Closed is what could lead around that or around the keys: extensions, notifications, verifying, devices, and what isn't sent.
 */
export const ACCESS = {
  subscribe: 'open', version: 'open', live: 'open', ready: 'open', rooms: 'open', room: 'open', messages: 'open', oneMessage: 'closed', happenings: 'open', media: 'message', sendText: 'tap',
  attachments: {location: {look: 'open', isKept: 'open', keep: 'tap'}, refusal: 'open', limit: 'open', smallerPhotos: 'open', send: 'tap', preview: 'message', tiny: 'message', blur: 'open'},
  linkPreviews: 'closed',
  places: {of: 'open', send: 'tap'},
  history: {hasOlder: 'open', isCutOff: 'open', isHeldUp: 'open', isBehind: 'open', loadOlder: 'open', hasNewer: 'open', loadNewer: 'open', loadBackTo: 'open', find: 'open'},
  around: {here: 'open', in: 'open'},
  reading: {firstUnread: 'open', position: 'open', missed: 'open', typing: 'open', sharing: 'open', markRead: 'tap', setTyping: 'tap', share: 'tap'},
  threads: {here: 'open', in: 'open', of: 'open', unread: 'open', mayBeFewer: 'open', news: 'open', settled: 'open', failed: 'open', list: 'open', markAllRead: 'tap'},
  drafts: 'closed',
  replies: {canReply: 'open', load: 'message'},
  pins: {list: 'open', watch: 'open', isPinned: 'open', mayChange: 'open', canPin: 'open', pin: 'tap', unpin: 'tap'},
  outbox: {failed: 'open', refusedText: 'open', isHeldUp: 'open', canRetry: 'open', canDrop: 'open', retry: 'tap', drop: 'tap'},
  uploads: {of: 'open', stuck: 'open', lost: 'closed', sendAgain: 'closed', giveUp: 'closed', notes: 'closed'},
  reactions: {canReact: 'open', recent: 'open', frequent: 'open', isMine: 'open', toggle: 'tap'},
  reminders: {list: 'open', isCopy: 'closed', canRemind: 'open', set: 'tap', move: 'tap', remove: 'tap', version: 'closed', prepare: 'closed', dropUnreadable: 'closed'},
  changes: {canEdit: 'open', losesFormatting: 'open', canCaption: 'open', canDelete: 'open', edit: 'tap', setCaption: 'tap', addCaption: 'tap', delete: 'tap', onDeleteRefused: 'closed'},
  marks: {unread: 'tap', favourite: 'tap', lowPriority: 'tap', notify: 'tap'},
  pictures: {url: 'picture'},
  people: {me: 'open', inRoom: 'open', former: 'open', watch: 'open', known: 'open', met: 'open', banned: 'open', profile: 'tap', lookUp: 'tap', find: 'tap', invite: 'tap', remove: 'tap', ban: 'tap', unban: 'tap'},
  devices: 'closed', verification: 'closed', verifyPerson: 'closed',
  identities: {of: 'open', others: 'open', isAloneWith: 'open', doubts: 'open', mayWrite: 'open', look: 'tap', watch: 'open', acceptChange: 'closed'},
  joining: {addressIn: 'open', linkTo: 'open', invitation: 'open', look: 'tap', direct: 'tap', group: 'tap', join: 'tap', leave: 'tap'},
  invitations: 'closed', bridgedChats: 'closed',
  replaced: {by: 'open', before: 'open', tooLate: 'open', settle: 'tap'},
  ownProfile: {current: 'open', load: 'open', saving: 'open', rename: 'tap', setPicture: 'tap'},
  roomSettings: {
    allowed: 'open', powers: 'open', mentionsEveryone: 'open', mayMentionEveryone: 'open', newcomersReadHistory: 'open', isOpenToAll: 'open',
    rename: 'tap', setTopic: 'tap', setPicture: 'tap', setRole: 'tap',
  },
  roomExtensions: 'closed', ownExtensions: 'closed', extensionFiles: 'closed', extensionPictures: 'closed',
  search: {messages: 'open', index: 'open'},
  shared: {list: 'open', trustIssue: 'message'},
  values: {of: 'open', put: 'tap'}, whoHas: 'closed',
  spaces: {list: 'open', invitations: 'open', allowed: 'open', roomsIn: 'tap', create: 'tap', add: 'tap', remove: 'tap'},
  newReactions: {unseen: 'open', seen: 'closed', lookingAt: 'closed'},
  notifications: 'closed', reactionNotifications: 'closed', arrivals: 'closed',
  answers: {sentBy: 'message', send: 'closed'},
} as const satisfies {readonly [Part in keyof ChatApi]-?: AccessTo<ChatApi[Part]>}

/**
 * What one has that's only for some conversations. Nearly everything is asked with a room's id first, or with a message, so that
 * decides. `any`: it's about no conversation. `later`: it answers with a promise, which rejects for another conversation.
 * `{not}`: what it says of one. `never`: it's about all of them, or leads to others. `neverLater`: the same, but it
 * answers with a promise. A function makes what there is instead.
 */
type ScopeOf<Part> = Part extends (...given: never[]) => infer Answer ? 'any' | Instead<Part> | (Answer extends Promise<unknown> ? 'later' | 'neverLater' : 'never' | {readonly not: Answer | (() => Answer)})
  : Part extends object ? 'never' | {readonly [Name in keyof Part]-?: ScopeOf<Part[Name]>} : 'any'

interface Has {
  /** A room's id, or a message. */
  isAbout(first: unknown): boolean
  /** Throws for another conversation. */
  check(first: unknown): void
  roomIds: readonly string[]
}
type Instead<Part> = (whole: ChatApi, has: Has) => Part
const itsRooms: Instead<ChatApi['rooms']> = (whole, {isAbout}) => () => whole.rooms().filter(({id}) => isAbout(id))
const itsThread: Instead<ChatApi['threads']['in']> = (whole, {check, roomIds}) => (roomId, threadId) => {
  check(roomId)
  return onlyRooms(whole.threads.in(roomId, threadId), roomIds)
}
const itsAround: Instead<ChatApi['around']['in']> = (whole, {check, roomIds}) => (roomId, eventId) => {
  check(roomId)
  return onlyRooms(whole.around.in(roomId, eventId), roomIds)
}
const itsLink: Instead<ChatApi['joining']['linkTo']> = (whole, {check}) => message => {
  check(message)
  return whole.joining.linkTo(message)
}
const itsReminders: Instead<ChatApi['reminders']['list']> = (whole, {isAbout}) => () => whole.reminders.list()?.filter(isAbout) ?? null
/** They're asked for by an id of their own. */
const checkReminder = (whole: ChatApi, {check}: Has, id: string) => check(whole.reminders.list()?.find(reminder => reminder.id === id))
const moveReminder: Instead<ChatApi['reminders']['move']> = (whole, has) => async (id, at) => {
  checkReminder(whole, has, id)
  await whole.reminders.move(id, at)
}
const removeReminder: Instead<ChatApi['reminders']['remove']> = (whole, has) => async id => {
  checkReminder(whole, has, id)
  await whole.reminders.remove(id)
}
const itsSearch: Instead<ChatApi['search']['messages']> = (whole, {check, roomIds}) => async (text, {roomId = roomIds.length === 1 ? roomIds[0] : undefined} = {}) => {
  if (roomId === undefined) throw new Refusal('This extension is only for some chats, so it has to say in which one to search.')
  check(roomId)
  return whole.search.messages(text, {roomId})
}

const NO: {readonly not: false} = {not: false}
const NOTHING: {readonly not: readonly []} = {not: []}
/** Like `ACCESS`, whole: what's new has to be decided about here, too. */
export const SCOPE = {
  subscribe: 'any', version: 'any', live: 'any', ready: 'any', rooms: itsRooms, room: {not: null}, messages: NOTHING, oneMessage: 'neverLater', happenings: NOTHING, media: 'later', sendText: 'later',
  attachments: {location: {look: 'any', isKept: 'later', keep: 'later'}, refusal: 'any', limit: 'any', smallerPhotos: 'any', send: 'later', preview: 'later', tiny: 'later', blur: {not: null}},
  linkPreviews: 'never',
  places: {of: {not: null}, send: 'later'},
  history: {hasOlder: NO, isCutOff: NO, isHeldUp: NO, isBehind: NO, loadOlder: 'later', hasNewer: NO, loadNewer: 'later', loadBackTo: 'later', find: 'later'},
  around: {here: 'any', in: itsAround},
  reading: {firstUnread: 'later', position: 'later', missed: {not: null}, typing: NOTHING, sharing: 'any', markRead: 'later', setTyping: 'later', share: 'neverLater'},
  threads: {here: 'any', in: itsThread, of: 'later', unread: {not: 0}, mayBeFewer: NO, news: NOTHING, settled: 'any', failed: NO, list: 'later', markAllRead: 'later'},
  drafts: 'never',
  replies: {canReply: NO, load: 'later'},
  pins: {list: {not: null}, watch: {not: () => () => {}}, isPinned: NO, mayChange: NO, canPin: NO, pin: 'later', unpin: 'later'},
  outbox: {failed: NOTHING, refusedText: {not: null}, isHeldUp: NO, canRetry: NO, canDrop: NO, retry: 'later', drop: 'later'},
  uploads: {of: {not: null}, stuck: {not: null}, lost: 'never', sendAgain: 'neverLater', giveUp: 'neverLater', notes: 'never'},
  reactions: {canReact: NO, recent: 'any', frequent: 'any', isMine: NO, toggle: 'later'},
  reminders: {list: itsReminders, isCopy: 'never', canRemind: NO, set: 'later', move: moveReminder, remove: removeReminder, version: 'never', prepare: 'neverLater', dropUnreadable: 'neverLater'},
  changes: {canEdit: NO, losesFormatting: NO, canCaption: NO, canDelete: NO, edit: 'later', setCaption: 'later', addCaption: 'later', delete: 'later', onDeleteRefused: 'never'},
  marks: {unread: 'later', favourite: 'later', lowPriority: 'later', notify: 'later'},
  pictures: {url: 'any'},
  people: {
    me: 'any', inRoom: 'later', former: 'later', watch: {not: () => () => {}}, banned: 'later', invite: 'later', remove: 'later', ban: 'later', unban: 'later',
    known: 'neverLater', met: 'neverLater', profile: 'any', lookUp: 'any', find: 'any',
  },
  devices: 'never', verification: 'never', verifyPerson: 'never',
  identities: {of: 'any', others: {not: null}, isAloneWith: NO, doubts: NOTHING, mayWrite: NO, look: 'any', watch: {not: () => () => {}}, acceptChange: 'neverLater'},
  joining: {addressIn: 'any', linkTo: itsLink, invitation: 'later', leave: 'later', look: 'neverLater', direct: 'neverLater', group: 'neverLater', join: 'neverLater'},
  invitations: 'never', bridgedChats: 'never',
  replaced: {by: 'never', before: 'never', tooLate: NOTHING, settle: {not: undefined}},
  ownProfile: {current: 'any', load: 'any', saving: 'any', rename: 'neverLater', setPicture: 'neverLater'},
  roomSettings: {
    isOpenToAll: {not: true}, allowed: 'later', powers: 'later', mentionsEveryone: 'any', mayMentionEveryone: 'later', newcomersReadHistory: 'later',
    rename: 'later', setTopic: 'later', setPicture: 'later', setRole: 'later',
  },
  roomExtensions: 'never', ownExtensions: 'never', extensionFiles: 'never', extensionPictures: 'never', arrivals: 'never', answers: {sentBy: 'later', send: 'neverLater'},
  search: {messages: itsSearch, index: {not: null}},
  shared: {list: 'later', trustIssue: 'later'},
  values: {of: {not: null}, put: 'later'}, whoHas: 'never',
  spaces: {list: 'never', invitations: 'never', allowed: 'neverLater', roomsIn: 'neverLater', create: 'neverLater', add: 'neverLater', remove: 'neverLater'},
  newReactions: {unseen: NOTHING, seen: 'never', lookingAt: 'never'},
  notifications: 'never', reactionNotifications: 'never',
} as const satisfies {readonly [Part in keyof ChatApi]-?: ScopeOf<ChatApi[Part]>}

type Scope = 'any' | Instead<unknown> | 'later' | 'never' | 'neverLater' | {readonly not: unknown}
interface Scopes {
  readonly [name: string]: Scope | Scopes
}
const isNot = (scope: Scope | Scopes): scope is {readonly not: unknown} => typeof scope === 'object' && 'not' in scope

/**
 * The chat with only these rooms in it, for one of a person's own that's for some conversations. Like `onlyRoom`, it's no protection.
 */
export const onlyRooms = (chat: ChatApi, roomIds: readonly string[]): ChatApi => {
  const byRooms = limited.get(chat) ?? new Map<string, ChatApi>()
  limited.set(chat, byRooms)
  const key = roomIds.toSorted().join(' ')
  const known = byRooms.get(key)
  if (known) return known
  const isAbout = (first: unknown) => roomIds.includes((typeof first === 'object' && first !== null ? (first as {roomId?: unknown}).roomId : first) as string)
  const check = (first: unknown) => { if (!isAbout(first)) throw new Refusal('This extension can’t reach another chat.') }
  const partOf = (given: Record<string, unknown>, scopes: Scopes, path = 'chat'): Record<string, unknown> => Object.fromEntries(Object.entries(scopes).flatMap(([name, scope]): [string, unknown][] => {
    const never = () => new Refusal(`This extension is only for some chats, so it can’t use ${path}.${name}.`)
    // Before it's read: another extension's limit can throw for what's closed to all (`allowedOf`).
    if (scope === 'never') return [[name, () => { throw never() }]]
    if (scope === 'neverLater') return [[name, () => Promise.reject(never())]]
    const value = given[name]
    if (value === undefined) return []
    if (typeof scope === 'function') return [[name, scope(chat, {isAbout, check, roomIds})]]
    if (scope === 'any') return [[name, value]]
    if (typeof scope === 'object' && !isNot(scope)) return [[name, partOf(value as Record<string, unknown>, scope, `${path}.${name}`)]]
    const act = value as Act
    if (scope === 'later') return [[name, async (...given: unknown[]) => {
      check(given[0])
      return act(...given)
    }]]
    const {not} = scope
    return [[name, (...given: unknown[]) => (isAbout(given[0]) ? act(...given) : typeof not === 'function' ? (not as () => unknown)() : not)]]
  }))
  const only = partOf(chat as unknown as Record<string, unknown>, SCOPE) as unknown as ChatApi
  byRooms.set(key, only)
  wholes.set(only, chat)
  return only
}

type Act = (...given: unknown[]) => unknown
export type Pass = <Answer>(send: () => Promise<Answer>) => Promise<Answer>
/** Around each call, whatever it's for. */
export type Around = <Answer>(call: () => Answer) => Answer
const asItIs: Around = call => call()
interface Accesses {
  readonly [name: string]: Access | Accesses
}

/** Nothing live: whoever could change it would change what achat goes by. */
const asGiven = (act: Act): Act => (...given) => {
  const found = act(...given)
  return found instanceof Promise ? found.then(handOut) : handOut(found)
}
const refusing = (isKnown: (value: unknown) => boolean, act: Act): Act => async (...given) => {
  if (!isKnown(given[0])) throw new Error('An extension can do that only with what it got from the chat, not with a copy or an address of its own.')
  return handOut(await act(...given))
}

const allowedOf = (given: Record<string, unknown>, access: Accesses, pass: Pass, around: Around, path = 'chat'): Record<string, unknown> => {
  const allowed: Record<string, unknown> = {}
  for (const [name, how] of Object.entries(access)) {
    const where = `${path}.${name}`
    if (!(name in given)) continue
    // Before it's read: what's given can be limited already, for another extension.
    if (how === 'closed') {
      Object.defineProperty(allowed, name, {get: () => around(() => { throw new Refusal(`No extension can use ${where}.`) })})
      continue
    }
    const value = given[name]
    if (value === undefined) continue
    const put = (act: Act) => { allowed[name] = (...sent: unknown[]) => around(() => act(...sent)) }
    if (how === 'message') put(refusing(isHandedOut, value as Act))
    else if (how === 'picture') put(refusing(isKnownPicture, value as Act))
    else if (how === 'tap') put(async (...sent: unknown[]) => handOut(await pass(async () => (value as Act)(...sent))))
    else if (typeof how === 'object') allowed[name] = allowedOf(value as Record<string, unknown>, how, pass, around, where)
    else if (typeof value === 'function') put(asGiven(value as Act))
    else allowed[name] = value
  }
  return allowed
}

/** What an extension may have of a chat (`ACCESS`). What needs a tap goes through `pass`, which can refuse it. */
export const onlyByTap = <Chat extends ChatApi | RoomChat>(chat: Chat, pass: Pass, around = asItIs): Chat => {
  const limited = allowedOf(chat as unknown as Record<string, unknown>, ACCESS, pass, around) as unknown as Chat
  const send = limited.sendText
  limited.sendText = async (roomId, text) => {
    if (typeof text?.body !== 'string' || !text.body.trim()) throw new Error('A message needs words in its “body”.')
    return send(roomId, text)
  }
  if ('threads' in limited) {
    limited.threads.in = (roomId, threadId) => around(() => onlyByTap((chat as ChatApi).threads.in(roomId, threadId), pass, around))
    limited.around.in = (roomId, eventId) => around(() => onlyByTap((chat as ChatApi).around.in(roomId, eventId), pass, around))
  }
  limits.set(limited, {chat, pass})
  return limited
}

/** Undoes what one extension's `pass` and its room took away, for what it calls with the chat it got. What another one's took away
 *  stays: the one in between can be busy with something else that the person asked for. */
export const takeOff = (chat: ChatApi | RoomChat, pass: Pass): ChatApi => {
  const limit = limits.get(chat)
  if (limit?.pass !== pass) return chat as ChatApi
  return wholes.get(limit.chat) ?? limit.chat as ChatApi
}

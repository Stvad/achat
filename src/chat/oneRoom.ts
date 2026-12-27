import type {ChatApi, Message} from './api'
import {handOut, isHandedOut, isKnownPicture} from './handedOut'

/** What an extension of a room gets of the chat. The names and arguments are those of `ChatApi`, so the same
 *  code works for a person's own extension, which has all of it. */
export type RoomChat = Pick<ChatApi, 'subscribe' | 'version' | 'ready' | 'rooms' | 'room' | 'messages' | 'sendText' | 'media'> & {
  reactions: Pick<ChatApi['reactions'], 'canReact' | 'toggle'>
  people: Pick<ChatApi['people'], 'me' | 'inRoom' | 'watch'>
}

const limited = new WeakMap<ChatApi, Map<string, RoomChat>>()
const wholes = new WeakMap<object, ChatApi>()
/** What was limited by `onlyByTap`, and with what. */
const limits = new WeakMap<object, {chat: ChatApi | RoomChat; pass: Pass}>()

/**
 * The chat with only one room in it. Code that runs in the page can get around this, so it's no protection.
 * It keeps an extension from reaching further by mistake, and is what a sandbox would hand on.
 */
export const onlyRoom = (chat: ChatApi, roomId: string): RoomChat => {
  const byRoom = limited.get(chat) ?? new Map<string, RoomChat>()
  limited.set(chat, byRoom)
  const known = byRoom.get(roomId)
  if (known) return known
  const isHere = (id: string) => id === roomId
  const here = <Given extends unknown[], Answer>(roomOf: (given: Given) => string, act: (...given: Given) => Promise<Answer>) =>
    async (...given: Given) => {
      if (!isHere(roomOf(given))) throw new Error('An extension of a conversation can’t reach another conversation.')
      return act(...given)
    }
  const ofMessage = ([{roomId: id}]: [Message, ...unknown[]]) => id
  const only: RoomChat = {
    subscribe: chat.subscribe,
    version: chat.version,
    ready: chat.ready,
    rooms: () => chat.rooms().filter(({id}) => isHere(id)),
    room: id => (isHere(id) ? chat.room(id) : null),
    messages: id => (isHere(id) ? chat.messages(id) : []),
    sendText: here(([id]) => id, chat.sendText),
    media: here(ofMessage, chat.media),
    reactions: {
      canReact: message => isHere(message.roomId) && chat.reactions.canReact(message),
      toggle: here(ofMessage, chat.reactions.toggle),
    },
    people: {
      me: chat.people.me,
      inRoom: here(([id]) => id, chat.people.inRoom),
      watch: (id, changed) => (isHere(id) ? chat.people.watch(id, changed) : () => {}),
    },
  }
  byRoom.set(roomId, only)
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
  subscribe: 'open', version: 'open', live: 'open', ready: 'open', rooms: 'open', room: 'open', messages: 'open', media: 'message', sendText: 'tap',
  attachments: {location: {look: 'open', isKept: 'open', keep: 'tap'}, refusal: 'open', send: 'tap', preview: 'message', blur: 'open'},
  places: {of: 'open', send: 'tap'},
  history: {hasOlder: 'open', isCutOff: 'open', isHeldUp: 'open', isBehind: 'open', loadOlder: 'open', hasNewer: 'open', loadNewer: 'open', loadBackTo: 'open', find: 'open'},
  around: {here: 'open', in: 'open'},
  reading: {firstUnread: 'open', missed: 'open', typing: 'open', sharing: 'open', markRead: 'tap', setTyping: 'tap', share: 'tap'},
  threads: {here: 'open', in: 'open', of: 'open', unread: 'open', news: 'open', settled: 'open', failed: 'open', list: 'open', markAllRead: 'tap'},
  drafts: 'closed',
  replies: {canReply: 'open', load: 'message'},
  outbox: {failed: 'open', refusedText: 'open', isHeldUp: 'open', canRetry: 'open', canDrop: 'open', retry: 'tap', drop: 'tap'},
  reactions: {canReact: 'open', recent: 'open', frequent: 'open', toggle: 'tap'},
  reminders: {list: 'open', canRemind: 'open', set: 'tap', move: 'tap', remove: 'tap', version: 'closed', prepare: 'closed', dropUnreadable: 'closed'},
  changes: {canEdit: 'open', losesFormatting: 'open', canCaption: 'open', canDelete: 'open', edit: 'tap', setCaption: 'tap', addCaption: 'tap', delete: 'tap'},
  marks: {unread: 'tap', favourite: 'tap', lowPriority: 'tap', notify: 'tap'},
  pictures: {url: 'picture'},
  people: {me: 'open', inRoom: 'open', former: 'open', watch: 'open', known: 'open', met: 'open', banned: 'open', profile: 'tap', find: 'tap', invite: 'tap', remove: 'tap', ban: 'tap', unban: 'tap'},
  devices: 'closed', verification: 'closed', verifyPerson: 'closed',
  identities: {of: 'open', others: 'open', isAloneWith: 'open', doubts: 'open', mayWrite: 'open', look: 'tap', watch: 'open', acceptChange: 'closed'},
  joining: {addressIn: 'open', linkTo: 'open', invitation: 'open', look: 'tap', direct: 'tap', group: 'tap', join: 'tap', leave: 'tap'},
  ownProfile: {current: 'open', load: 'open', saving: 'open', rename: 'tap', setPicture: 'tap'},
  roomSettings: {
    allowed: 'open', powers: 'open', mentionsEveryone: 'open', mayMentionEveryone: 'open', newcomersReadHistory: 'open',
    rename: 'tap', setTopic: 'tap', setPicture: 'tap', setRole: 'tap',
  },
  roomExtensions: 'closed', ownExtensions: 'closed',
  search: {messages: 'open', index: 'open'},
  spaces: {list: 'open', invitations: 'open', allowed: 'open', roomsIn: 'tap', create: 'tap', add: 'tap', remove: 'tap'},
  notifications: 'closed',
} as const satisfies {readonly [Part in keyof ChatApi]-?: AccessTo<ChatApi[Part]>}

type Act = (...given: unknown[]) => unknown
export type Pass = <Answer>(send: () => Promise<Answer>) => Promise<Answer>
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

const allowedOf = (given: Record<string, unknown>, access: Accesses, pass: Pass, path = 'chat'): Record<string, unknown> => {
  const allowed: Record<string, unknown> = {}
  for (const [name, how] of Object.entries(access)) {
    const where = `${path}.${name}`
    if (!(name in given)) continue
    // Before it's read: what's given can be limited already, for another extension.
    if (how === 'closed') {
      Object.defineProperty(allowed, name, {get: () => { throw new Error(`No extension can use ${where}.`) }})
      continue
    }
    const value = given[name]
    if (value === undefined) continue
    if (how === 'message') allowed[name] = refusing(isHandedOut, value as Act)
    else if (how === 'picture') allowed[name] = refusing(isKnownPicture, value as Act)
    else if (how === 'tap') allowed[name] = async (...sent: unknown[]) => handOut(await pass(async () => (value as Act)(...sent)))
    else allowed[name] = how === 'open' ? typeof value === 'function' ? asGiven(value as Act) : value : allowedOf(value as Record<string, unknown>, how, pass, where)
  }
  return allowed
}

/** What an extension may have of a chat (`ACCESS`). What needs a tap goes through `pass`, which can refuse it. */
export const onlyByTap = <Chat extends ChatApi | RoomChat>(chat: Chat, pass: Pass): Chat => {
  const limited = allowedOf(chat as unknown as Record<string, unknown>, ACCESS, pass) as unknown as Chat
  const send = limited.sendText
  limited.sendText = async (roomId, text) => {
    if (typeof text?.body !== 'string' || !text.body.trim()) throw new Error('A message needs words in its “body”.')
    return send(roomId, text)
  }
  if ('threads' in limited) {
    limited.threads.in = (roomId, threadId) => onlyByTap((chat as ChatApi).threads.in(roomId, threadId), pass)
    limited.around.in = (roomId, eventId) => onlyByTap((chat as ChatApi).around.in(roomId, eventId), pass)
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

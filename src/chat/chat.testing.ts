import {expect} from 'vitest'
import type {ChatApi} from './api'
import {createDevice} from './drafts.testing'

/** What a test has to say of something: only as much as matters to it. Another chat has to be one of these, too (`threads.in`). */
type Some<T> = T extends ChatApi ? T : T extends (...given: infer Given) => infer Result ? {method(...given: Given): Some<Result>}['method'] // its parameters may be narrower, as with the methods of `ChatApi`
  : T extends Promise<infer Result> ? Promise<Some<Result>>
    : T extends Blob | ImageData | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> ? T
      : T extends readonly (infer Each)[] ? readonly Some<Each>[]
        : T extends object ? {[Name in keyof T]?: Some<T[Name]>} : T
export type SomeChat = {[Name in keyof ChatApi]?: Some<ChatApi[Name]>}

/** For what a test has to give itself, if anything asks for it. */
const none = (): never => { throw new Error('Not given') }

/** All there is, and nothing going on. A new part of `ChatApi` goes here. */
const quiet = (): ChatApi => ({
  subscribe: () => () => {},
  version: () => 0,
  live: () => false,
  ready: () => true,
  rooms: none,
  room: none,
  messages: none,
  oneMessage: none,
  happenings: none,
  sendText: none,
  media: none,
  arrivals: {watch: none},
  answers: {send: none, sentBy: none},
  attachments: {location: {look: none, isKept: none, keep: none}, refusal: none, limit: none, smallerPhotos: none, send: none, preview: none, tiny: none, blur: none},
  shared: {list: none, trustIssue: none},
  values: {of: none, put: none},
  whoHas: {in: () => null, tell: none},
  linkPreviews: {uploadPicture: none},
  places: {of: none, send: none},
  history: {hasOlder: none, isCutOff: none, isHeldUp: none, isBehind: none, loadOlder: none, hasNewer: none, loadNewer: none, loadBackTo: none, find: none},
  around: {here: null, in: none},
  reading: {firstUnread: none, position: none, missed: none, markRead: none, typing: none, setTyping: none, sharing: () => ({reading: true, typing: true}), share: none},
  threads: {here: null, in: none, of: none, unread: none, mayBeFewer: none, news: none, settled: none, failed: none, list: none, markAllRead: none},
  drafts: createDevice().reopen(),
  replies: {canReply: none, load: none},
  pins: {list: none, watch: none, isPinned: none, mayChange: none, canPin: none, pin: none, unpin: none},
  outbox: {failed: none, refusedText: none, isHeldUp: none, canRetry: none, retry: none, canDrop: none, drop: none},
  uploads: {of: () => null, stuck: () => null, lost: () => [], sendAgain: async () => {}, giveUp: async () => {}, notes: () => []},
  reactions: {canReact: none, toggle: none, isMine: none, recent: none, frequent: none},
  reminders: {list: none, isCopy: () => false, version: none, prepare: none, canRemind: none, set: none, move: none, remove: none, dropUnreadable: none},
  changes: {canEdit: none, losesFormatting: none, edit: none, canCaption: none, setCaption: none, addCaption: none, canDelete: none, delete: none, onDeleteRefused: none},
  marks: {unread: none, favourite: none, lowPriority: none, notify: none},
  pictures: {url: none},
  people: {me: '@me:x', inRoom: none, former: none, watch: none, known: none, met: none, find: none, profile: none, lookUp: none, invite: none, remove: none, banned: none, ban: none, unban: none},
  devices: {list: none, watch: none},
  verification: {current: none, asked: none, canJoin: none, isKeyless: none, start: none, join: none, match: none, differ: none, stop: none, decline: none},
  identities: {of: none, look: none, watch: none, others: none, isAloneWith: none, doubts: none, mayWrite: none, acceptChange: none},
  verifyPerson: {current: none, canVerify: none, asked: none, start: none, match: none, differ: none, stop: none, decline: none},
  joining: {addressIn: none, linkTo: none, direct: none, group: none, invitation: none, look: none, join: none, leave: none},
  invitations: {acceptWhere: none, servers: none, addServer: none, removeServer: none},
  bridgedChats: {makeDirect: none},
  replaced: {by: none, before: none, tooLate: none, settle: none},
  ownProfile: {current: none, load: none, saving: none, rename: none, setPicture: none},
  roomSettings: {
    isOpenToAll: none, allowed: none, powers: none, setRole: none, mentionsEveryone: none, mayMentionEveryone: none, newcomersReadHistory: none, rename: none, setTopic: none, setPicture: none,
  },
  roomExtensions: {list: none, isSettled: () => true, replaced: () => [], open: none, mayChange: none, whoMayChange: none, putBy: none, isLost: none, forEveryone: none, setForEveryone: none, current: none, ask: none, load: none, look: none, put: none, remove: none},
  ownExtensions: {list: none, update: none, load: none, isKept: none, save: none, pictures: async () => [], forget: none, dropUnreadable: none},
  extensionFiles: {in: none, load: none, send: none},
  extensionPictures: {in: async () => [], load: none, copy: none, send: none},
  search: {messages: none, index: none},
  spaces: {list: none, invitations: none, create: none, roomsIn: none, allowed: none, add: none, remove: none},
  notifications: {session: 'session', register: none, unregister: none, isRegistered: none, registeredKeys: none, areRead: none},
  newReactions: {unseen: () => [], seen: none, lookingAt: () => {}},
  reactionNotifications: {isSettled: none, isOn: none, isBlocked: none, set: none, keep: none, leave: none},
})

const isPart = (value: unknown): value is object => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
/** Fails the test by itself, because what asks can catch what's thrown. `madeIn` is the test that made the chat: something that
 *  goes on after it is noticed only in another one. */
const refusing = (name: string, madeIn: string | undefined) => () => {
  const why = `The test gives no chat.${name}, and something asked for it${madeIn ? ` (a chat made in “${madeIn}”)` : ''}`
  try { expect.soft(name, why).toBeUndefined() } catch { /* only in a test */ }
  throw new Error(why)
}
/** Puts what's missing into what the test gave, which stays the same object: tests change it, and look at it afterwards. */
const complete = (given: object, all: object, madeIn: string | undefined, path = ''): void => {
  for (const [name, value] of Object.entries(all)) {
    const own = Object.getOwnPropertyDescriptor(given, name)
    if (own?.get) continue // it answers for all of it
    if (!own) Object.defineProperty(given, name, {value: value === none ? refusing(path + name, madeIn) : isPart(value) ? {} : value, writable: true, enumerable: true, configurable: true})
    const now = (given as Record<string, unknown>)[name]
    if (isPart(value) && isPart(now)) complete(now, value, madeIn, `${path}${name}.`)
  }
}

/** A chat for a test: it has what's given, and there's nothing going on otherwise. Asking it for anything else fails the test and says for what,
 *  except where a getter answers for a whole part. */
export const standIn = (given: SomeChat = {}): ChatApi => {
  complete(given, quiet(), expect.getState().currentTestName)
  return given as ChatApi
}

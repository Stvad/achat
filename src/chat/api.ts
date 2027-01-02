import type {Attachment, Attachments} from './attachments'
import type {Drafts} from './drafts'
import type {LinkPreview} from './linkPreviews'
import type {OutgoingPreview, OwnLinkPreviews} from './ownLinkPreviews'
import type {Places} from './places'
import type {QuotedPicture} from './quotedPictures'
import type {ReminderPicture} from './reminderPictures'
import type {Shared} from './shared'
import type {CodeFile, Fetching, Following} from './codeFiles'
import type {DeliveryPlace} from '@/engine/uploads'
import type {UploadNote} from './uploadNotes'

export type {Attachment, OutgoingAttachment} from './attachments'
export type {MadePhotos, PhotoSize} from './smallerPhotos'
export type {Fetching, Following} from './codeFiles'
export type {LinkPreview} from './linkPreviews'
export type {PlaceIn} from './location'
export type {Drafts} from './drafts'
export type {OutgoingPreview} from './ownLinkPreviews'
export type {Place, SharedPlace} from './places'
export type {QuotedPicture} from './quotedPictures'
export type {ReminderPicture} from './reminderPictures'
export type {SharedItem, SharedKind} from './shared'
export type {UploadNote, UploadTry} from './uploadNotes'

/**
 * The chat domain: what every part of achat above the Matrix layer talks to.
 *
 * Features use only this, never the engine or the session. That is deliberate: it's the
 * vocabulary extensions (and the agents that write them) will build with, and it is where
 * a room-by-room permission check can sit once extensions aren't all our own code.
 */
export interface RoomSummary {
  id: string
  name: string
  /** Null until it's known. */
  encrypted: boolean | null
  invited: boolean
  /** A conversation with one person rather than a group. */
  direct: boolean
  /** The other person in a direct chat. */
  personId: string | null
  /** For `pictures.url`. */
  picture: string | null
  topic: string
  /** Messages this person wants to be told about, mentions and replies in threads included. */
  unread: number
  /** Of those, the ones that aren't in a thread. */
  unreadInRoom: number
  /** The server's ids of your messages with reactions that notified and that you haven't seen. No number has them. `reactionNotifications.isSettled`
   *  says whether that's sure. */
  unreadReactions: readonly string[]
  /** The last reaction to one of your messages since you've been there, from whatever app (`ChatApi.newReactions`). No number has it. */
  newReaction: {
    who: string
    /** The emoji. Empty for a picture of somebody's own. */
    key: string
    /** The beginning of your message. Empty while it isn't known, and if it can't be shown. */
    text: string
    at: number
  } | null
  mentions: number
  /** Something new was said, including what `notify` keeps quiet. */
  quietNews: boolean
  /** New replies in threads, when nothing else is new and `preview` shows none of them. Otherwise 0. `newInThreadsMayBeFewer` says whether that's a number to show. */
  newOnlyInThreads: number
  /** As `threads.mayBeFewer` says it of these. */
  newInThreadsMayBeFewer: boolean
  /** By hand, to come back to. */
  markedUnread: boolean
  notify: NotifyMode
  favourite: boolean
  lowPriority: boolean
  /** When the newest message was sent, also one that came after what `preview` shows because that's `unsent`. */
  lastActivity: number
  /** What was said last, in a line. In a group it begins with who said it. */
  preview: string
  /** As `Message.read` has it of that. Null where it isn't yours, in a group, and while it's `unsent`. */
  previewRead: boolean | null
  /** The server's id of that message, or of the last one that has none in words. While it's `unsent`, of the newest that was sent. */
  lastEventId: string | null
  /** What `preview` shows is yours and hasn't been sent: it's on its way or waits, or it won't be until you do something. */
  unsent: 'waits' | 'failed' | null
  /** It was closed for a newer one, so nothing can be sent there any more. `ChatApi.replaced` knows where it goes on. */
  replaced: boolean
  /** You're in the one that it goes on in, which says so too. Then it's only there for its old messages. */
  leftBehind: boolean
  /** Something you wrote only got there once it was closed (`ChatApi.replaced.tooLate`). */
  sentTooLate: boolean
}

/** Somebody has read up to here. */
export interface Seen {
  /** The user id. */
  id: string
  /** When, if that's known. */
  at: number | null
}

export type NotifyMode = 'all' | 'mentions' | 'none'

export interface Reaction {
  key: string
  count: number
  mine: boolean
  /** User ids, in the order they reacted. */
  by: readonly string[]
}

/** Somebody else's reaction to one of your messages, which you haven't seen. */
export interface NewReaction {
  /** The server's id of the message. */
  eventId: string
  /** The thread that the message is in. */
  threadId: string | null
  key: string
  /** The user id. */
  by: string
  at: number
  /** It came a moment ago with its room on the screen, so it may well be seen already. */
  isJustNow: boolean
}

/** Why shown content may not be what its sender wrote. A `sign` is a small mark that explains itself. */
export interface TrustIssue {
  text: string
  level: 'warning' | 'note' | 'sign'
}

/** Someone a text is meant for, by the exact words that stand for them in it. */
export interface Mention {
  userId: string
  text: string
}

/** What other people are told about you. */
export interface Sharing {
  /** How far you've read. */
  reading: boolean
  /** That you're writing something. */
  typing: boolean
}

/** A message as it's shown with another, which answers it or links to it. */
export interface Quote {
  /** The server's id for it, for `history.loadBackTo`. */
  id: string
  senderName: string | null
  text: string
  /** For `attachments.tiny` and `attachments.blur`, if it's a photo, a video or a sticker. Null if its sender hid it, or if there's nothing small to show. */
  picture: QuotedPicture | null
  /** `unknown` until `replies.load` has fetched and checked it. `gone`: deleted, or nothing that can be shown. */
  state: 'unknown' | 'known' | 'gone'
  /** Show it with the quote: the server can make a reply quote a message it made up. */
  trustIssue: TrustIssue | null
}

/** A message to come back to. Each message has at most one. */
export interface Reminder {
  /** Random, and the same on all of this person's devices. */
  id: string
  roomId: string
  /** The server's id of the message. */
  eventId: string
  /** When to bring it back. Stays after that, until it's removed. */
  at: number
  /** The message as it was when the reminder was set. Looking it up later would tell the server which one it is. */
  senderName: string
  /** Null in one that an earlier version of achat has set. */
  senderId: string | null
  /** The beginning of it. Empty for one that can't be shown, or whose sender is ignored. */
  text: string
  /** If it's a photo or a video that was on the screen then, and its sender didn't hide it. */
  picture: ReminderPicture | null
  trustIssue: TrustIssue | null
}

/** Nothing with parts of its own, or it could pass for something that the chat gave out (src/chat/handedOut.ts). */
export interface PersonValue {
  personId: string
  value: string | number | boolean
}

/** What someone wrote, on its way out. */
export interface OutgoingText {
  /** May contain basic Markdown. `@room` in it tells everyone, if this person may do that. */
  body: string
  /** Goes without its formatted version, for one that's too long with both (`fitsInOne`). Not for words that may hide something: everybody sees those then. */
  plain?: true
  /** Those whose words are no longer in `body` are left out. */
  mentions?: readonly Mention[]
  /** The message it answers. */
  replyTo?: Message
  /** The thread it goes into. If `replyTo` is in one, it's that one. */
  threadId?: string | null
  /** Of a link in it. Null if its sender wants none, which other apps are told. */
  linkPreview?: OutgoingPreview | null
}

/** The thread that a message began. */
export interface ThreadSummary {
  replies: number
  /** When the last one was sent. */
  lastAt: number
  /** How many of them are from others and new to you. */
  unread: number
  /** As `ChatApi.threads.mayBeFewer`. */
  mayBeFewer: boolean
  /** Something you wrote there didn't send. */
  failed: boolean
  /** Who wrote there, the latest first. Empty where only the server has told of the thread, which doesn't say. */
  people: readonly Pick<Person, 'id' | 'name' | 'picture'>[]
  /** The last message there, its words cut short. Null in the same case. */
  last: ThreadEnd | null
}
export interface ThreadEnd extends Pick<Message, 'senderName' | 'mine' | 'trustIssue'> {
  /** What it says, or what it is. */
  words: string
}

export interface Message {
  /** For telling messages apart in this list. It doesn't outlive the app being open. */
  id: string
  /** The server's id, the same for everyone. Null until the message is sent. */
  eventId: string | null
  /** What this device called it before it was sent. Null for what it didn't send since achat was opened. */
  transactionId: string | null
  roomId: string
  senderId: string
  senderName: string
  /** Like `Person.picture`. */
  senderPicture: string | null
  mine: boolean
  sentAt: number
  /** Matrix msgtype (`m.text`, `m.image`, `m.audio`…), `m.sticker`, `live-location`, `gallery`, `undecryptable`,
   *  `deleted` for one that's there only because a thread is about it, or `unsupported` for something achat can't show, with the engine's name for it as the body. */
  kind: string
  /** The text, a file's name, or what a place is called. */
  body: string
  /** What the sender wrote with a file. */
  caption: string | null
  edited: boolean
  /** It was changed here, and others don't have that yet. */
  isChanging: boolean
  reactions: readonly Reaction[]
  /** What it answers. That can be in another place: a thread, or the room. */
  replyTo: Quote | null
  /** Messages of the same room that it links to, except the one it answers. Only the first few. */
  linked: readonly Quote[]
  /** What it brought along to show of the pages it links to (src/chat/linkPreviews.ts). Empty for most, and where its sender wants none. */
  linkPreviews: readonly LinkPreview[]
  /** The thread it's shown in, named by the server's id of the thread's first message. Null in the room,
   *  which shows only that first message. */
  threadId: string | null
  /** The thread it began, where the room shows it. */
  thread: ThreadSummary | null
  /** Whose last read message this is. Not whoever wrote it, nor whoever has written something after it since. */
  seenBy: readonly Seen[]
  /** Only on a message of yours in a chat with one person (`RoomSummary.personId`), once the server has it: whether they've read it, or something
   *  after it, or have written since. False says only that nobody knows: they can keep it to themselves. And Matrix doesn't
   *  say whether a message is on somebody's device. */
  read: boolean | null
  /** `waiting`: a try failed, for example offline, and it will be tried again. `failed`: it won't. */
  status: 'sent' | 'sending' | 'waiting' | 'failed'
  /** Why it failed, if that's known and worth saying. */
  notSentBecause: string | null
  /** It mentions this person, or everyone, or a word they chose to be told about. */
  highlighted: boolean
  /** The shell displays this, not renderers, so a custom one can't hide it. */
  trustIssue: TrustIssue | null
  /** For a photo, video, sound, file or sticker. */
  attachment: Attachment | null
  /** What the engine knows about it beyond this; its shape depends on `kind`. Written by the sender: don't trust it. */
  content: Readonly<Record<string, unknown>>
}

/** What's needed to load a message's file. */
export type FileOf = Pick<Message, 'kind' | 'attachment' | 'content'>

/** Something that happened in a room and that nobody wrote. It isn't a `Message`: it's never the first unread one, nor the
 *  last one. In the list of rooms, the engine counts a call between two people as unread. */
export interface Happening {
  /** For telling them apart in this list, like a message's. */
  id: string
  /** `unclear`: somebody deleted what it was, and `person` may have joined or left. `named` is for the chat. `encrypted`:
   *  encryption was turned on. `called`: from another app, because achat can't take or make calls. How the chat was set up
   *  isn't in here. */
  kind: 'called' | 'joined' | 'unclear' | 'left' | 'removed' | 'banned' | 'named' | 'encrypted'
  at: number
  /** Whom it's about. The same as `by` where nobody else had a hand in it. */
  person: HappeningPerson
  by: HappeningPerson
  /** The chat's new name, on one line and cut short. Null when it was taken away, and for all other kinds. */
  name: string | null
  /** The `id` of the message in `messages` before it, null if there's none. */
  after: string | null
}
/** The name is on one line and cut short, and with the id where they could be mistaken for someone else. Anybody can call
 *  themselves what reads like a sentence, so it belongs in quotes. */
export type HappeningPerson = Pick<Person, 'id' | 'name' | 'me'>

export interface Person {
  id: string
  /** With the id where they could be mistaken for someone else. */
  name: string
  me: boolean
  /** For `pictures.url`. */
  picture: string | null
}

export interface Acquaintance extends Person {
  /** The latest first. */
  roomIds: readonly string[]
}

export interface RoomPerson extends Person {
  role: 'admin' | 'moderator' | null
  /** What the role comes from: the higher, the more they may do. */
  level: number
  /** Asked to join, but hasn't yet. */
  invited: boolean
  /** Not in the room, and can't come back until that's lifted. */
  banned: boolean
}
export type Role = 'admin' | 'moderator' | 'member'
/** What only some may do in a room. */
export type Power = 'remove' | 'ban' | 'delete' | 'change' | 'roles'

export type Address =
  | {kind: 'person'; id: string}
  /** `via` are servers that know the room. */
  | {kind: 'room'; address: string; via: string[]; messageId: string | null}
export type RoomAddress = Extract<Address, {kind: 'room'}>

export interface RoomPreview {
  id: string
  name: string
  topic: string
  picture: string | null
  /** Null when the server doesn't say, like the next one. */
  people: number | null
  encrypted: boolean | null
  /** A group of rooms, with no conversation of its own. */
  space: boolean
  /** `maybe`: only an invitation, or being in some other room, lets you in. */
  access: 'joined' | 'open' | 'maybe'
}

export interface Invitation {
  from: Person | null
  /** Whether you share a room with whoever sent it. */
  known: boolean
  reason: string
}

/** One that waits for an answer, also one to a space. */
export interface WaitingInvitation {
  roomId: string
  /** The Matrix id of who sent it, and its server. */
  from: string
  server: string
  /** Set if it says that it's to a chat from elsewhere, and whether that's only somebody's request to write to this person. Anyone who
   *  makes a room can say so. */
  bridged: {isRequest: boolean} | null
}

/** A room that a bridge made for a chat elsewhere. */
export interface BridgedChat {
  /** The server of the account that says so. */
  server: string
  /** As the bridge has it: a chat with one other person, and one that's only their request to write to this person. */
  isOfTwo: boolean
  isRequest: boolean
}

/** What was said when a room was closed for a newer one. */
export interface Replacement {
  /** Null if that names no room. */
  next: Pick<RoomAddress, 'address' | 'via'> | null
  /** Who said so. Anyone who may close a room can name any other one. */
  by: Person
  /** Whether you're in the new one already. */
  joined: boolean
  /** Whether the new one says that it replaces this one. Null while you're in it and that isn't known yet. */
  confirmed: boolean | null
}

/** A small program that a room carries for everyone in it. */
export interface RoomExtension {
  /** Stays the same when there's a new version. */
  id: string
  /** The message with its code. Another one with every version. */
  eventId: string
  /** The user id of whoever made that message the room's extension. */
  addedBy: string
}

/** A small program that changes achat for one person, on all of their devices: one of their own, or one that a room carries
 *  and they decided about. Two devices can change it without knowing of each other, so it counts its changes
 *  (src/app/extensions/merge.ts). */
export interface OwnExtension {
  id: string
  /** Which one of a room this is about. Null for the person's own. */
  carried: {roomId: string; id: string; eventId: string} | null
  /** As its author calls it. */
  name: string
  /** Who sent the message that this code is from, as they were called then, and whether the person changed the code since. Not
   *  sure if somebody else could have made that message, such as the server. Null if it isn't from one, or that isn't known.
   *  `sentAt` is when that was, as the server said. Only to tell older versions from newer ones: earlier entries don't have it. */
  from: {id: string; name: string; isChanged: boolean; isSure: boolean; sentAt?: number} | null
  /** SHA-256 of exactly the code that the person agreed to. Empty if they said no to it before they ever agreed. */
  hash: string
  /** Where its code is in the account. Random, so that the server can't recognize code that's public. Of a room's ones, only long ones have that
   *  (`isLong` in src/chat/ownExtensions.ts). For the others it's empty: the room has the code. */
  at: string
  /** Only in these rooms. Null for everywhere. */
  rooms: readonly string[] | null
  /** Stays in the list, so that a device that doesn't know yet can't bring it back. */
  removed: boolean
  /** How often any of the above changed. */
  changes: number
  /** By device: how often it was switched off there, and how many of those someone took back who knew of them, by switching
   *  it on. It's on while there's none left (`isOn` in src/app/extensions/merge.ts). */
  offs: Readonly<Record<string, readonly [times: number, takenBack: number]>>
  /** Of one of a room, all of the below. Which version it is (`ExtensionCode`), as the person's device read it when they agreed. */
  version?: string
  /** If they said that new versions needn't ask: whose, as they were told, and how often it had been switched off, and made to ask
   *  again, on each device until then. It ends once either is more (`isTaking` in src/app/extensions/merge.ts). */
  takes?: {people: readonly string[]; offs: Counts; asks: Counts} | null
  /** By device: how often they said that new versions have to ask again. */
  asks?: Counts
  /** What came without asking, the newest last. Those that they've been told of stay with only their version, so that no device tells
   *  them again. */
  came?: readonly CameVersion[]
  /** The message with the version that the room had when they said that they keep theirs. That one isn't asked about again. */
  kept?: string
}
type Counts = Readonly<Record<string, number>>
export interface CameVersion {
  /** `ExtensionCode`. What tells them apart: the server says which message has which id. */
  version: string
  eventId: string
  /** For their order, also when two devices bring theirs together. */
  nth: number
  told?: true
  hash: string
  /** Who wrote it, and what they were called. */
  by: string
  name: string
}
export interface OwnExtensionList {
  /** Random, and stays the same. */
  id: string
  /** Goes up with every change, on any device. */
  revision: number
  items: readonly OwnExtension[]
}

/** As the message with the file says. `load` gives no code with another name or hash. */
export interface ExtensionInFile {
  name: string
  hash: string
  /** In bytes. */
  size: number
  pictures?: readonly ExtensionPicture[]
}

/** What the author of an extension shows of it (src/chat/extensionPictures.ts): where that is, and the hash that it has to have. They can show anything, so a yes
 *  to the code says nothing about it. */
export type ExtensionPicture = CodeFile & {
  w: number
  h: number
  mimetype: string
  caption?: string
  /** It's of a version before, because this one came without any. */
  isEarlier?: true
}

/** What's known of a version without fetching a file. */
export interface ExtensionAbout {
  /** As its author calls it. Null if it has none. */
  name: string | null
  /** SHA-256 of its code. `load` gives no other. */
  hash: string
  /** How long that is, in bytes. */
  size: number
  /** The name of whoever sent the code. In a room that isn't encrypted, the server could have made it up, and the code too. */
  writtenBy: string
  writer: {id: string; mine: boolean}
  /** Whether the room was, as far as `trustIssue` goes by it. False if that wasn't known. */
  encrypted: boolean
  /** Set only if somebody else made it the room's extension. */
  addedBy: string | null
  /** Whether both may still add extensions to the room. */
  mayStillChange: boolean
  trustIssue: TrustIssue | null
  /** Stands for this code, the extension it's for, and all that came before it, by hashes. The same for whoever reads the message. */
  version: string
  /** The `version` that this one took the place of, as its message says. Null for the first, where nobody could say, and if the
   *  message is about another extension. */
  after: string | null
  /** The message that has that one, for finding it. It can be another one: only `version` proves it. */
  afterId: string | null
  /** Those that its message names, if there are any. */
  pictures?: readonly ExtensionPicture[]
  /** Whether its message says that it's the first. Without that and without an `after`, there may have been others. */
  isFirst?: boolean
  /** When it was sent, as the server says. Missing if it doesn't. */
  sentAt?: number
  /** Its code, if the message itself has it. Missing if that's a file. */
  source?: string
}
export interface ExtensionCode extends ExtensionAbout {
  source: string
  /** Whether the message is nothing but what achat writes when somebody puts code into a room. In any other, people can have passed on
   *  the code without knowing that it's there. */
  isAsWritten: boolean
}

/** Something from someone else that has just been sent: nearly always a message. */
export interface Arrival {
  roomId: string
  /** The server's id for it. */
  eventId: string
  senderId: string
  /** In plain text, without words that the sender hid. Empty for what has none, such as a poll. With a `trustIssue` it can be what a notification would say. */
  text: string
  /** It's meant for this person in particular, as far as the server says. That's never checked. */
  mention: boolean
  /** Why it isn't certain who wrote this, or that anybody did: the server could have made it up. */
  trustIssue: TrustIssue | null
}

export interface FoundMessage {
  /** The server's id for it. */
  id: string
  roomId: string
  /** Empty for a chat that isn't in the list. */
  roomName: string
  /** Who wrote it, for beside the name of its chat: "You", or null if that chat is only with this person and has their name. */
  from: string | null
  body: string
  sentAt: number
  /** The words of `body` that matched. */
  matched: readonly string[]
}

export interface SearchPage {
  found: readonly FoundMessage[]
  /** Reads the next page. Null after the last. */
  more: (() => Promise<SearchPage>) | null
}

export interface ThreadPage {
  threads: readonly Message[]
  /** Reads the next page. Null after the last. */
  more: (() => Promise<ThreadPage>) | null
}

/** How much of the history a search covers. `still-reading`: older messages are being fetched.
 *  `some-unreadable`: part of it couldn't be fetched or decrypted. `full`: only the newest are kept. */
export type SearchReach = 'everything' | 'still-reading' | 'some-unreadable' | 'full'

/** A group of rooms. It has people of its own, and being in it doesn't put anyone into its rooms. */
export interface Space {
  id: string
  name: string
  topic: string
  picture: string | null
  /** With those in spaces within it. */
  roomIds: ReadonlySet<string>
}
/** A room that a space lists. All but `access` was written by whoever made the room. */
export interface SpaceRoom extends Pick<RoomPreview, 'id' | 'name' | 'picture' | 'people' | 'space' | 'access'> {
  via: readonly string[]
}

export interface Device {
  id: string
  name: string | null
  /** Null if the server doesn't say. */
  lastSeen: number | null
  /** The one achat is running on. */
  current: boolean
  /** Null as long as this device isn't verified itself, because then it can't tell. */
  verified: boolean | null
  /** Whether `verification.start` can compare emoji with it. Also with one that's verified, which may never have got the keys. */
  canVerify: boolean
  /** Where the server signs it out. Null if there's no such page, for this device, and unless this one `hasKeys`. */
  signOutPage: string | null
}

export interface DeviceList {
  /** This one first, then the last used. */
  devices: Device[]
  /** Whether this device can read all that's in the key backup. If not, another may hold the only copy of
   *  the account's keys. Null while the engine is still finding out. */
  hasKeys: boolean | null
  /** The server's own page for the account's devices. */
  page: string | null
}

/** Two devices of one account show the same emoji if nobody is between them. */
export type Comparison =
  /** `asked`: a request is with the other device. If not, it was called off, and `join` asks again. `isSlow`: for so long without an
   *  answer that it may never have shown. The engine drops a request from a device that it hasn't heard of yet. */
  | {step: 'waiting'; asked: boolean; isSlow?: boolean}
  /** `emoji` is empty if the other device can only show numbers. */
  | {step: 'compare'; emoji: readonly {symbol: string; name: string}[]; numbers: readonly number[]}
  /** Waits for the other device to say the same. `isSlow`: for so long that its answer may have got lost. `isKeyless`: this device
   *  counts as verified by now, and didn't get the keys. */
  | {step: 'matched'; isSlow: boolean; isKeyless?: boolean}
  | {step: 'done'}
  /** Nothing was verified, unless it `failed`, which can be half-way. `keyless`: this device counts as verified, and didn't get the
   *  keys. `unasked`: two requests crossed, and the next one couldn't be sent. */
  | {step: 'ended'; why: 'declined' | 'different' | 'stopped' | 'failed' | 'keyless' | 'unasked'}

/** What's known about who someone is. `verified`: this account compared emoji with them, and nothing has changed
 *  since. `changed`: it did, and that no longer holds. `none`: they have nothing that could be verified yet. */
export type Trust = 'verified' | 'unverified' | 'changed' | 'none'

export interface Identity {
  trust: Trust
  /** Devices signed in to their account that they haven't confirmed, by name. Those get the keys to new messages too. */
  unconfirmed: readonly string[]
}

/** A reason to stop and think before writing in a room. */
export interface Doubt extends Identity {
  person: Person
}

export interface LostUpload {
  address: string
  /** What the server answered. Null if the time for it ran out before it got there. */
  status: number | null
  /** Null if its message was never seen here, such as when achat was closed just then. */
  place: DeliveryPlace | null
  /** It's just being sent again or given up. */
  isBusy: boolean
}
/** `beganAt` and `allOutAt` are times of `performance.now()`. */
export interface UploadOnItsWay {
  size: number
  /** How many bytes are out as far as the browser knows. On a slow connection the last few MB can still be in this device's
   *  buffers, and in any case the server has them only a good while later. */
  sent: number
  beganAt: number
  /** Since when all of them have. */
  allOutAt: number | null
  /** The server has said that it has the file. The message itself is still to go. */
  isIn: boolean
  /** Bytes per second until the server had them, from earlier files on this device (src/chat/uploadSpeed.ts). */
  usualSpeed: number | null
  /** It gets there also if achat leaves the screen meanwhile. */
  goesOn: boolean
}

export interface ChatApi {
  /** Calls back after anything visible changed, at most once per frame or so. */
  subscribe(listener: () => void): () => void
  /** Goes up on every change; pairs with `subscribe` for useSyncExternalStore. */
  version(): number
  /** Whether everything the server knew is here, as far as achat can tell: not right after starting, nor offline. */
  live(): boolean
  /** False until there's something to show, or it's known that there won't be. */
  ready(): boolean
  /** In no order that means anything. */
  rooms(): readonly RoomSummary[]
  room(roomId: string): RoomSummary | null
  /** Without what was written in threads, which `threads.in` has. */
  messages(roomId: string): readonly Message[]
  /** One message given the server's id, also in a thread, or one that isn't loaded: as on the screen if it's there, or else the server is asked. It doesn't change any
   *  more, and has nothing of what others did to it. Rejects if it isn't there (src/chat/oneMessage.ts). */
  oneMessage(roomId: string, eventId: string): Promise<Message>
  /** Who came and went, and the like, among what `messages` has loaded (src/chat/happenings.ts). Nothing in a thread. */
  happenings(roomId: string): readonly Happening[]
  /** Sends basic Markdown as formatted text too. */
  sendText(roomId: string, text: OutgoingText): Promise<void>
  /** `onNotYet` is told, once or more, if the file is still on its way. Then it's waited for, some minutes at most. */
  media(message: FileOf, onNotYet?: () => void): Promise<Blob>
  /** src/chat/attachments.ts */
  attachments: Attachments
  /** src/chat/ownLinkPreviews.ts. Those that came with messages are in them (`Message.linkPreviews`). */
  linkPreviews: OwnLinkPreviews
  /** The photos, files and links of a room, also those in messages that aren't loaded (src/chat/shared.ts). */
  shared: Shared
  /** Points on the map that people send (src/chat/places.ts). Not where photos were taken, which is `attachments.location`. */
  places: Places
  /** `messages` returns what's loaded, up to the newest, or only some around an old one (`around`). This loads
   *  more (src/chat/history.ts). */
  history: {
    /** Whether there may be messages before the ones loaded. Can turn true again: after a gap in
     *  syncing, the room starts over with its newest messages. */
    hasOlder(roomId: string): boolean
    /** Whether the server doesn't show you how a thread began, as when you joined later. Then nothing older comes. */
    isCutOff(roomId: string): boolean
    /** Whether the page being loaded has to wait, because the server refused for now. */
    isHeldUp(roomId: string): boolean
    /** Whether messages may be missing among the ones loaded, until the server was asked. In a room only after its list has started over (`Timeline.isBehind`). */
    isBehind(roomId: string): boolean
    /** Loads one page, which may contain nothing visible. */
    loadOlder(roomId: string): Promise<void>
    /** Whether there may be messages after the ones loaded. Only around an old message. */
    hasNewer(roomId: string): boolean
    loadNewer(roomId: string): Promise<void>
    /** Loads back to a message, given the server's id, and answers with the message's own id.
     *  Rejects when it was deleted, isn't there, or is thousands of messages back. Around an old message it loads nothing. */
    loadBackTo(roomId: string, eventId: string): Promise<string>
    /** Gets to a message however old it is, and says where it is: here or in the usual chat, with its own id there, or in
     *  the chat around a message (`around.in`). Rejects when it was deleted or isn't there. */
    find(roomId: string, eventId: string): Promise<{id: string; around: string | null}>
  }
  /** src/chat/around.ts */
  around: {
    /** The message around which this object shows a room. Null for the usual one, which goes up to the newest. */
    here: string | null
    /** The same chat, where the room has only messages around an old one: `messages`, `history` and `reading` are about
     *  those. New messages don't come there, and nothing counts as read. Always the same object for the same message. */
    in(roomId: string, eventId: string): ChatApi
  }
  /** src/chat/reading.ts */
  reading: {
    /** Loads back to the first message you haven't read, or from which the room was marked as unread, and answers with the server's id. Null when there's
     *  none. Rejects when that can't be told, which isn't the same. */
    firstUnread(roomId: string): Promise<string | null>
    /** Another text whenever that can have another answer, because more was read, here or on another device, or something was marked
     *  as unread. It says nothing else. Usually it takes no request, while finding the first unread message can take many. */
    position(roomId: string): Promise<string>
    /** Null when the room has everything the server knew. Otherwise, such as after starting, it settles once what
     *  others wrote meanwhile has arrived, and says whether there was anything. Without a connection it waits. Fails
     *  when the conversation couldn't be opened. */
    missed(roomId: string): Promise<boolean> | null
    /** Up to a message, or everything, except in the room's threads (`threads.markAllRead`). */
    markRead(roomId: string, upTo?: Message): Promise<void>
    /** User ids of others who are writing there. Who writes in a thread is only in that one, if their app says so: only achat does. */
    typing(roomId: string): readonly string[]
    /** Does nothing when you don't share it. Lasts a few seconds, so repeat it. */
    setTyping(roomId: string, typing: boolean): Promise<void>
    sharing(): Sharing
    /** Says whether the choice could be saved. If not, it lasts until achat starts again. */
    share(change: Partial<Sharing>): Promise<boolean>
  }
  /** src/chat/threads.ts */
  threads: {
    /** The thread that this object is limited to. Null for the usual one, which has everything. */
    here: string | null
    /** The same chat, where the room is only one of its threads: `messages`, `history` and `reading` are
     *  about that, and what's sent there goes into it. So whatever works for a room works for a thread.
     *  Always the same object for the same thread. Any message in the room can be the first of one. */
    in(roomId: string, threadId: string): ChatApi
    /** The thread that a message is in, given the server's id of the message. Null when it's in the room itself, undefined when that can't be found out soon. */
    of(roomId: string, eventId: string): Promise<string | null | undefined>
    /** How many replies are new to you, in one thread or in all of the room's. `mayBeFewer` says whether that's a number to show. */
    unread(roomId: string, threadId?: string): number
    /** Whether what a program said in passing may be among those, which isn't new. Until achat can tell, there's no number to show. */
    mayBeFewer(roomId: string, threadId?: string): boolean
    /** The room's threads with something new, the last of that and when it was sent, and how much of it this person
     *  wants to be told about. */
    news(roomId: string): readonly {threadId: string; eventId: string; at: number; notifying: number}[]
    /** False while there may be news in threads that isn't counted yet, such as after starting. */
    settled(): boolean
    /** Whether something you wrote in a thread there didn't send. */
    failed(roomId: string): boolean
    /** The messages that began the room's threads, the most recently answered first. Asks the server. */
    list(roomId: string): Promise<ThreadPage>
    /** Marks as read what was counted as new in the room's threads (`unread`), not what has come since. Also what can't be decrypted at
     *  the end of the room and turns out to be in a thread. */
    markAllRead(roomId: string): Promise<void>
  }
  /** src/chat/drafts.ts */
  drafts: Drafts
  /** src/chat/replies.ts */
  replies: {
    canReply(message: Message): boolean
    /** Fetches what a message replies to and links to, unless it's loaded. Call it each time a quote is shown,
     *  because the original may have been deleted since. */
    load(message: Pick<Message, 'roomId' | 'replyTo' | 'linked'>): Promise<void>
  }
  /** The messages that somebody pinned in a room, for everyone in it (src/chat/pins.ts). */
  pins: {
    /** The newest pin first. The same list until something in it changes. Null until it's known, which takes `watch`. A quote stays
     *  `unknown` until `replies.load` is called with it as one of `linked`, which only achat's own parts can do so far. */
    list(roomId: string): readonly Quote[] | null
    /** Keeps all of this up to date for a room, until the returned function is called. */
    watch(roomId: string): () => void
    isPinned(message: Pick<Message, 'roomId' | 'eventId'>): boolean
    /** Whether this person may pin and unpin there. False until it's known. */
    mayChange(roomId: string): boolean
    /** Whether it's something they could pin now. */
    canPin(message: Message): boolean
    pin(message: Message): Promise<void>
    unpin(message: Pick<Message, 'roomId' | 'eventId'>): Promise<void>
  }
  /** Your messages that haven't been sent (src/chat/outbox.ts). */
  outbox: {
    /** What won't be sent there unless someone tries again, threads included, the oldest first. Nothing for a room that wasn't
     *  opened lately, except changes that the server refused: those have the `eventId` of the message, and say what it should.
     *  In a closed room, also what's held back because of a changed identity. */
    failed(roomId: string): readonly Message[]
    /** What was typed for such a change, to go on with it. Null for anything else. */
    refusedText(message: Message): OutgoingText | null
    /** Whether something else there waits for one of those. */
    isHeldUp(roomId: string): boolean
    canRetry(message: Message): boolean
    retry(message: Message): Promise<void>
    canDrop(message: Message): boolean
    /** Rejects when it was sent after all. */
    drop(message: Message): Promise<void>
  }
  /** Files on their way to the server (src/chat/uploads.ts). */
  uploads: {
    /** How far a message's file is in this try. Null if none is under way, or not that one. The message itself can be out already. */
    of(message: Message): UploadOnItsWay | null
    /** The message there whose file keeps failing although there's a connection. The engine goes on trying.
     *  `status` is what the server answered last, null if it broke off or hung. `holdsUp`: something else waits for it. */
    stuck(roomId: string): {message: Message; status: number | null; holdsUp: boolean} | null
    /** Files that the server won't take any more although their message is out (src/chat/deliveries.ts): in this room, or everywhere, also from before
     *  achat was started. */
    lost(roomId?: string): readonly LostUpload[]
    /** Sends its message anew, with the file, and deletes the first. */
    sendAgain(upload: LostUpload): Promise<void>
    /** Deletes its message, and forgets the file. */
    giveUp(upload: LostUpload): Promise<void>
    /** The last larger or failed ones on this device, the newest last (src/chat/uploadNotes.ts). */
    notes(): UploadNote[]
  }
  /** src/chat/reactions.ts */
  reactions: {
    canReact(message: Message): boolean
    /** Adds your reaction, or takes it back. */
    toggle(message: Message, key: string): Promise<void>
    /** Whether you react with it as of your last click, also where `message` hears of that late, such as in a thread. So `toggle` does
     *  the opposite. */
    isMine(message: Message, key: string): boolean
    /** The ones you used last on any device, the newest first. Null until that's known. May hold more than emoji. */
    recent(): readonly string[] | null
    /** The ones you use most, first. */
    frequent(): Promise<readonly string[]>
  }
  /** Messages to come back to, on all of this person's devices (src/chat/reminders.ts). */
  reminders: {
    /** Soonest first. Null while they can't be read, for example before the history is unlocked. */
    list(): readonly Reminder[] | null
    /** Whether that's only what this device had last, because the server couldn't be asked since achat started. */
    isCopy(): boolean
    /** Tells copies of the list apart that are kept elsewhere: which list, the same on all devices, and a
     *  number that goes up with every change. Null while there's no list. */
    version(): {id: string; revision: number} | null
    /** Makes sure that there is a list, so that the person's other devices can already know which one
     *  it is when the first reminder is set. */
    prepare(): Promise<void>
    canRemind(message: Message): boolean
    /** Replaces the one this message has. Like the next two, rejects when it couldn't be saved. */
    set(message: Message, at: number): Promise<void>
    move(id: string, at: number): Promise<void>
    remove(id: string): Promise<void>
    /** Gives up a list that this device can't read, so that there can be a new one. Only once it's sure
     *  that this device has the account's keys: then nobody can read it. */
    dropUnreadable(): Promise<void>
  }
  /** Changes to messages already sent (src/chat/changes.ts). */
  changes: {
    canEdit(message: Message): boolean
    /** Whether editing would drop formatting from another app, hidden words included. `mentions` go with the text. */
    losesFormatting(message: Message, mentions?: readonly Mention[]): boolean
    edit(message: Message, text: OutgoingText): Promise<void>
    canCaption(message: Message): boolean
    /** Changes the text sent with a file, or adds some. Null takes it away. */
    setCaption(message: Message, text: OutgoingText | null): Promise<void>
    /** Adds text that nobody typed, so nothing in it is Markdown. Leaves alone what someone may have
     *  written meanwhile: false if the message has text by now, was deleted, or isn't loaded any more. */
    addCaption(message: Message, text: Pick<OutgoingText, 'body' | 'mentions'>): Promise<boolean>
    /** Also what others wrote, where this account may and once the room was opened. */
    canDelete(message: Message): boolean
    /** For everyone, and for good. It's gone here at once, and the server hears of it as soon as it can be reached. */
    delete(message: Message): Promise<void>
    /** Calls back when the server wouldn't delete a message, which then shows again. Not for one from before achat was started, nor
     *  if `delete` rejected. */
    onDeleteRefused(listener: (message: Message) => void): () => void
  }
  /** How this person keeps their own list, on all their devices (src/chat/rooms.ts). */
  marks: {
    /** It opens there again if `from` has the server's id of a message, on this person's other devices too. */
    unread(roomId: string, from?: string): Promise<void>
    favourite(roomId: string, on: boolean): Promise<void>
    lowPriority(roomId: string, on: boolean): Promise<void>
    /** `on` is what the account does for such a room without a setting of its own, or everything if that's nothing. A direct chat is one, however
     *  many are in it. */
    notify(roomId: string, mode: NotifyMode | 'on'): Promise<void>
  }
  /** Pictures of rooms and people (src/chat/pictures.ts). */
  pictures: {
    /** An address for an image element. The same picture gives the same one. */
    url(picture: string): Promise<string>
  }
  /** src/chat/people.ts */
  people: {
    /** Your own user id. */
    me: string
    /** Those with the most say first, then those who haven't joined yet. */
    inRoom(roomId: string): Promise<RoomPerson[]>
    /** Somebody who was there and isn't any more, by the name they had. Null for anyone else. */
    former(roomId: string, personId: string): Promise<Person | null>
    /** Calls back when someone joins, leaves or changes. Returns how to stop. */
    watch(roomId: string, changed: () => void): () => void
    /** Everyone you have a direct chat with. */
    known(): Promise<Person[]>
    /** Who is in your latest conversations, apart from very big ones, and in which. */
    met(): Promise<Acquaintance[]>
    /** Asks the server. It knows people you share a room with, and those who are listed publicly. */
    find(text: string): Promise<Person[]>
    profile(personId: string): Promise<Person>
    /** The same, but null if the server says that nobody has this id. If that can't be known, for example because their
     *  server doesn't answer, it rejects and says so in words to show. */
    lookUp(personId: string): Promise<Person | null>
    invite(roomId: string, personId: string): Promise<void>
    remove(roomId: string, personId: string): Promise<void>
    /** Who can't come back. They aren't in `inRoom`. */
    banned(roomId: string): Promise<RoomPerson[]>
    /** Also removes them. */
    ban(roomId: string, personId: string): Promise<void>
    /** They still need an invitation then, or a room that's open to all. */
    unban(roomId: string, personId: string): Promise<void>
  }
  /** Where your account is signed in (src/chat/devices.ts). */
  devices: {
    list(): Promise<DeviceList>
    /** Calls back when what this device may say or do about them changes, and when it's connected again. Returns how to stop. */
    watch(changed: () => void): () => void
  }
  /** Comparing emoji with another device of your own (src/chat/verification.ts). A device that has the
   *  account's keys only starts this, with one the person picked. It never accepts a request. */
  verification: {
    /** The one this device takes part in. */
    current(): Comparison | null
    /** Another of your devices wants to compare. Only one at a time, by the id of its request. */
    asked(): {id: string; canVerify: boolean} | null
    /** Whether this device lacks the keys, and so can `join`. Also one that another device has verified without giving it any. */
    canJoin(): boolean
    /** Whether it counts as verified all the same, because its keys never came. */
    isKeyless(): boolean
    /** From a device that has the keys, with exactly that one. */
    start(deviceId: string): Promise<void>
    /** From a device without them: asks the others, and until `stop` takes up what one of them starts. */
    join(): Promise<void>
    match(): Promise<void>
    differ(): Promise<void>
    /** Leaves it, and calls it off unless it's over. */
    stop(): void
    /** Says no to who `asked`. */
    decline(): void
  }
  /** Who people are, as far as this account has checked it (src/chat/identities.ts). It comes from the engine's own
   *  look at the signatures, never from what the server or another person says. */
  identities: {
    /** As of the last look. Null while it isn't known. */
    of(personId: string): Identity | null
    look(personId: string): Promise<Identity>
    /** Keeps `of` up to date for the people in a room, until the returned function is called. */
    watch(roomId: string): () => void
    /** Who else is in a watched room or invited to it, as far as that was heard. Null until it's known. Nothing about
     *  trust can go by this. */
    others(roomId: string): readonly RoomPerson[] | null
    /** Whether a watched room has nobody else in it. Which rooms are chats with someone is up to the server, so that
     *  alone doesn't say who is there. */
    isAloneWith(roomId: string, personId: string): boolean
    /** Those in a watched room whom there's something to warn about. In one that isn't encrypted there's nothing to lose. */
    doubts(roomId: string): readonly Doubt[]
    /** False while someone there isn't who was verified, and nobody has decided what to do about it. Nothing is
     *  sent then anyway: that's looked at once more right before. */
    mayWrite(roomId: string): boolean
    /** Takes someone whose identity `changed` for unverified from now on. */
    acceptChange(personId: string): Promise<void>
  }
  /** Comparing emoji with someone else (src/chat/verifyPerson.ts). It gives them nothing: only what this
   *  device then says about them changes. */
  verifyPerson: {
    /** The one that's going on. `done` only once the engine counts them as verified. */
    current(): {personId: string; now: Comparison} | null
    /** Whether this device has the account's keys, without which it can't vouch for anyone. Null until it's known. */
    canVerify(): boolean | null
    /** Someone you have a chat with wants to compare. */
    asked(): {id: string; personId: string} | null
    /** Asks them in the chat you have with them, or takes up what they asked. */
    start(personId: string): Promise<void>
    match(): Promise<void>
    differ(): Promise<void>
    /** Leaves it, and calls it off unless it's over. */
    stop(): void
    /** Says no to who `asked`. */
    decline(): void
  }
  /** Starting, joining and leaving conversations (src/chat/joining.ts). Those that open one give its room id. */
  joining: {
    /** The person or room in a Matrix id, a room's address or a matrix.to link. */
    addressIn(text: string): Address | null
    /** A link to a message, for `addressIn` and other Matrix apps. Only whoever is in the room can read it there. Throws until it's sent. */
    linkTo(message: Message): string
    /** The chat you already have with this person, their invitation to one, or a new encrypted one. */
    direct(personId: string): Promise<string>
    group(details: {name: string; people: readonly string[]; encrypted: boolean}): Promise<string>
    invitation(roomId: string): Promise<Invitation>
    look(address: RoomAddress): Promise<RoomPreview>
    /** Also accepts an invitation. */
    join(address: Pick<RoomAddress, 'address' | 'via'>): Promise<string>
    /** Also declines an invitation. */
    leave(roomId: string): Promise<void>
  }
  /** Invitations that are accepted without asking (src/chat/invitations.ts). */
  invitations: {
    /** Accepts those for which `accepts` says yes, the ones that wait already as well, until what it returns is called. It's asked again whenever
     *  something changes. Never one to a room that this person has left or declined here: that no counts for more. */
    acceptWhere(accepts: (invitation: WaitingInvitation) => boolean): () => void
    /** The servers whose invitations this person wants accepted, on all of their devices. Null until it's known. */
    servers(): readonly string[] | null
    /** Takes what somebody typed, also a web address or somebody's Matrix id there. */
    addServer(typed: string): Promise<void>
    removeServer(server: string): Promise<void>
  }
  /** Chats that a bridge brings from elsewhere (src/chat/bridgedChats.ts). */
  bridgedChats: {
    /** Lists those with one other person among the direct chats, and has them notify like those, until what it returns is called. Only what comes
     *  from the servers in `from`, for which `accepts` says yes. Each once, on whichever device, and never over what this person has chosen for a room.
     *  It waits until the bridge has filled the room with old messages, so that those make no sound. */
    makeDirect(which: {from(): readonly string[]; accepts(chat: BridgedChat): boolean}): () => void
  }
  /** Rooms that were closed for a newer one (src/chat/replaced.ts). */
  replaced: {
    /** What the one who closed it says. Null if it's open, and until it's known. */
    by(roomId: string): Replacement | null
    /** The room that goes on in this one: both say so, and you're in both. */
    before(roomId: string): string | null
    /** What you wrote that only got there once it was closed, because it waited for a connection. The oldest first. Maybe nobody
     *  reads it. The server takes it from an admin, and from everyone if only the closing was sent. Only of the last week, and
     *  nothing for a room that wasn't opened lately. */
    tooLate(roomId: string): readonly Message[]
    /** Doesn't tell of this one again, nor of those before it, on any of your devices. */
    settle(message: Message): void
  }
  /** How everyone on Matrix sees you (src/chat/ownProfile.ts). What it is now: `people.profile`. */
  ownProfile: {
    /** As of the last `load`, with what was saved since. */
    current(): Person | null
    load(): Promise<void>
    /** Whether a change is under way, and why the last one failed. */
    saving(): {now: boolean; error: string}
    /** This and `setPicture` go one at a time. Most servers also replace what was set for one room only. */
    rename(name: string): Promise<void>
    /** Cut to a square. Null takes it away. */
    setPicture(picture: Blob | null): Promise<void>
  }
  /** What a room is like for everyone in it (src/chat/roomSettings.ts). */
  roomSettings: {
    /** What this person may do there. */
    allowed(roomId: string): Promise<{invite: boolean; change: boolean; remove(person: RoomPerson): boolean; ban(person: RoomPerson): boolean; unban(person: RoomPerson): boolean
      /** Those you may give them, without the one they have. For yourself, only lower ones. */
      roles(person: RoomPerson): Role[]
      /** Whether you, or `by`, could take that role away from someone again. */
      canTakeBack(role: Role, by?: RoomPerson): boolean
    }>
    /** What a role, or somebody as they are now, may do there. Each room can have rules of its own. */
    powers(roomId: string): Promise<(who: Role | RoomPerson) => Power[]>
    /** Rejects if they no longer have the level that `person` says. Ends once the change has come back too, or after a while. */
    setRole(roomId: string, person: RoomPerson, role: Role): Promise<void>
    /** Whether a text says `@room` so that it means everyone, and not in code, an address or a quote. */
    mentionsEveryone(text: OutgoingText): boolean
    /** Whether `@room` tells everyone when this person writes it, or who's given. From others it's only a word. */
    mayMentionEveryone(roomId: string, personId?: string): Promise<boolean>
    /** Whether someone new can read what was written before they came. Inviting them gives them the keys. */
    newcomersReadHistory(roomId: string): Promise<boolean>
    /** Whether people may be able to come in without an invitation. Null while that isn't known. */
    isOpenToAll(roomId: string): boolean | null
    rename(roomId: string, name: string): Promise<void>
    setTopic(roomId: string, topic: string): Promise<void>
    /** Null removes it. */
    setPicture(roomId: string, picture: File | null): Promise<void>
  }
  /** What a room carries (src/chat/roomExtensions.ts). To the chat it's only text: src/app/extensions decides what runs. */
  roomExtensions: {
    /** The same list until something changes. Empty until `open` was called for the room. */
    list(roomId: string): readonly RoomExtension[]
    /** The ids of those that have another version by now, while the server hasn't said yet which. `list` is without them meanwhile, and another one
     *  once this changes. One that was removed is in neither. */
    replaced(roomId: string): readonly string[]
    /** Whether `list` is what the room has now, as far as achat can know. Not after a change or a gap in syncing, until the server has answered. `list` can be what
     *  it was before, and goes on counting for what runs. */
    isSettled(roomId: string): boolean
    /** Call when the room comes on the screen. From then on the list follows changes. */
    open(roomId: string): void
    /** Whether this person may add, replace and remove them. Not the same as `roomSettings.allowed`, which goes by the name and picture. */
    mayChange(roomId: string): Promise<boolean>
    /** Everybody who is in the room and may. */
    whoMayChange(roomId: string): Promise<RoomPerson[]>
    /** Whether everyone there may, also without a role, and whether this person may decide that. */
    forEveryone(roomId: string): Promise<{isOn: boolean; mayDecide: boolean}>
    /** Ends once the change has come back too, or after a while. */
    setForEveryone(roomId: string, isOn: boolean): Promise<void>
    /** Asks the server, also for a room that isn't on the screen. */
    current(roomId: string): Promise<readonly RoomExtension[]>
    /** The same, but `list` doesn't follow the room for that: so much state isn't fetched again and again for a room that nobody opens. Can take as long as the
     *  server does. */
    ask(roomId: string): Promise<readonly RoomExtension[]>
    /** Fetches the code. The server can answer differently each time, so what a person approved has to be kept. */
    load(roomId: string, extension: RoomExtension, following?: Fetching): Promise<ExtensionCode>
    /** What its message says of it. Code that's a file isn't fetched for that. */
    look(roomId: string, extension: RoomExtension): Promise<ExtensionAbout>
    /** The id of the extension that a message put into the room, as achat does that. Null if it didn't, or not with these words. */
    putBy(message: Pick<Message, 'kind' | 'roomId' | 'eventId' | 'body'>): Promise<string | null>
    /** Whether the server says that it doesn't have its file any more. */
    isLost(roomId: string, extension: RoomExtension): Promise<boolean>
    /** Sends the code as a message, and resolves once `list` has it. With the `id` of one that's there, it's the new version of that.
     *  Changes nothing if the room has others by then than `seen`, though the message with the code may be there already.
     *  Gives what was put there. The pictures have to be that room's (`extensionPictures.copy`). If the message gets too long, it goes without them. */
    put(roomId: string, code: {name: string; source: string; pictures?: readonly ExtensionPicture[]}, id?: string, seen?: readonly RoomExtension[], following?: Following): Promise<RoomExtension & Pick<ExtensionCode, 'version'>>
    remove(roomId: string, id: string): Promise<void>
  }
  /** Extensions that are only this person's (src/chat/ownExtensions.ts). To the chat they're only text, too. */
  ownExtensions: {
    /** Undefined while it can't be read, for example before the history is unlocked. Null when there's none. */
    list(): OwnExtensionList | null | undefined
    /** `make` gets what the account has right now, and returns what to put in its place. Null changes nothing. */
    update(make: (now: OwnExtensionList | null) => OwnExtensionList | null): Promise<void>
    /** Rejects if exactly this code isn't there, with `Gone` (src/chat/codeFiles.ts) if the server had it as a file and lost that. */
    load(from: Pick<OwnExtension, 'at' | 'hash'>, following?: Fetching): Promise<string>
    /** Whether exactly this code is there, as far as can be known without fetching it. */
    isKept(from: Pick<OwnExtension, 'at' | 'hash'>): Promise<boolean>
    /** Saves code, before a list names it. Without `pictures`, those that are there stay. */
    save(at: string, source: string, following?: Following, pictures?: readonly ExtensionPicture[]): Promise<void>
    /** Those that are there with exactly this code. Null if that isn't there, and then nobody can say. */
    pictures(from: Pick<OwnExtension, 'at' | 'hash'>): Promise<readonly ExtensionPicture[] | null>
    /** For code that no list names any more. */
    forget(at: string): Promise<void>
    /** Like `reminders.dropUnreadable`. */
    dropUnreadable(): Promise<void>
  }
  /** Messages that bring an extension as a file, because it's too long for their text (src/chat/extensionFiles.ts). */
  extensionFiles: {
    /** What a message says of the one that it brings. Null if it brings none. */
    in(message: Message): Promise<ExtensionInFile | null>
    /** Fetches its code. Rejects if that's anything else than the message says. `trustIssue` is that of the message as it was found for this, which can
     *  be worse than what the one on the screen has. */
    load(message: Message, following?: Fetching): Promise<{source: string; trustIssue: TrustIssue | null}>
    /** `words` are for apps that don't know of extensions. */
    send(roomId: string, extension: {source: string; words: string; pictures?: readonly ExtensionPicture[]}, following?: Following): Promise<void>
  }
  /** The pictures that come with an extension (src/chat/extensionPictures.ts). */
  extensionPictures: {
    /** Those in a message that brings one extension, in its text or as a file. Asks the server, once for each message. */
    in(message: Message): Promise<readonly ExtensionPicture[]>
    /** Rejects if the server has lost it, or has something else. */
    load(picture: ExtensionPicture): Promise<Blob>
    /** Uploads them once more, encrypted where this room is. Those that can't be had in time are left out. */
    copy(pictures: readonly ExtensionPicture[], roomId: string, following?: Following): Promise<readonly ExtensionPicture[]>
    /** Sends a text that has an extension, with pictures of that room, or without them if it gets too long. */
    send(roomId: string, words: string, pictures: readonly ExtensionPicture[], following?: Pick<Following, 'onLeftOut'>): Promise<void>
  }
  /** Messages as they come in, in every room (src/chat/arrivals.ts). */
  arrivals: {
    /** Tells of each once while achat is open. Not of what this person's settings keep quiet, of what was sent more
     *  than a minute ago, such as while there was no connection, or of what couldn't be read when it came. Without `isHeard`, of all rooms. Returns how to stop. */
    watch(listener: (arrival: Arrival) => void, isHeard?: (roomId: string) => boolean): () => void
  }
  /** What an extension answers by itself (src/chat/answers.ts). Everyone's achat can tell it from what a person sent. */
  answers: {
    /** `by` is the extension's name. In the thread, if the message is in one. Rejects if a program sent that message, if it
     *  can't be read or has a `trustIssue`, or if it's about another message, as an edit is. `check` runs right before it
     *  goes out, and throws if that isn't allowed any more. */
    send(to: Arrival, text: string, by: string, check: () => void): Promise<void>
    /** The name of the extension that sent a message by itself, as its sender's achat says. Null if a person sent it. */
    sentBy(message: Pick<Message, 'kind' | 'roomId' | 'eventId'>): Promise<string | null>
  }
  /** What each person in a conversation sets for all to see, such as a score or a vote, apart from its messages (src/chat/values.ts).
   *  Everybody has a value of their own under a name, so nobody's takes the place of another's. For extensions: anybody can
   *  change their achat to say anything here, also about others. */
  values: {
    /** The same list until something changes. Null while it isn't known. New ones show while the conversation is open. */
    of(roomId: string, name: string): readonly PersonValue[] | null
    /** Sets one's own. `of` has it at once. Resolves once it's sent, and if that fails, what was there before is back. Of several
     *  in quick succession, only the last one may be sent. */
    put(roomId: string, name: string, value: PersonValue['value']): Promise<void>
  }
  /** Who has which of a conversation's extensions on, for showing it (src/chat/whoHas.ts). It's what each person's achat says, and nobody can check that. So
   *  nothing may run or be decided by it. */
  whoHas: {
    /** By the person: the extensions of the conversation that they have on, by their ids, each with the message that has their version. The same object until
     *  something changes. Somebody who isn't in there has never said anything, and may use another app. Null while it isn't known. */
    in(roomId: string): ReadonlyMap<string, ReadonlyMap<string, string>> | null
    /** Says it of oneself, in place of what was said before. Nobody is notified. `may` is asked right before it goes out, which can be a while after. If it says no, or there's
     *  no room for it, `in` doesn't have it then. */
    tell(roomId: string, on: ReadonlyMap<string, string>, may: () => boolean): Promise<void>
  }
  /** Looks through messages on this device, encrypted ones too (src/chat/search.ts). */
  search: {
    /** Those with every word, newest first. If there are none, those that nearly match, the best first. */
    messages(text: string, options?: {roomId?: string}): Promise<SearchPage>
    /** What there is to search, null until it's known. `messages` grows as older ones are read and new ones arrive.
     *  `changes` goes up when the same words may find something else, also if there are as many as before. */
    index(): {reach: SearchReach; messages: number; changes: number} | null
  }
  /** Groups of rooms (src/chat/spaces.ts). */
  spaces: {
    /** Those you're in. */
    list(): Space[]
    invitations(): readonly Pick<Space, 'id' | 'name'>[]
    /** Resolves to its id. */
    create(space: {name: string; people: readonly string[]}): Promise<string>
    /** What it lists itself, in its order. Asks the server. */
    roomsIn(spaceId: string): Promise<SpaceRoom[]>
    /** What you may do with its list, its people, and its name and picture. */
    allowed(spaceId: string): Promise<{rooms: boolean; invite: boolean; change: boolean}>
    add(spaceId: string, roomId: string): Promise<void>
    /** Only from the list: the room and everyone in it stay as they are. */
    remove(spaceId: string, roomId: string): Promise<void>
  }
  /** Reactions to your messages that you haven't seen, whichever app they were sent with (src/chat/newReactions.ts). Until a room is opened, its
   *  summary has the last one (`RoomSummary.newReaction`). */
  newReactions: {
    /** Those in a room and its threads whose message wasn't on the screen since, the newest first. */
    unseen(roomId: string): readonly NewReaction[]
    /** That message was on the screen, or somebody went there. */
    seen(roomId: string, eventId: string): void
    /** The room that's on the screen, or null. Its summary has none any more, nor does it get one while it's there. */
    lookingAt(roomId: string | null): void
  }
  /** Notifications about reactions to your messages, for all of your devices. The server decides about them, so your other apps
   *  show them too. Only those that were sent with achat. */
  reactionNotifications: {
    /** Null until it's known, or while nobody has chosen and no device has asked for them. */
    isOn(): boolean | null
    /** Whether it's known which of what's new in a room are reactions and which are messages. The interface hears when it is. */
    isSettled(roomId: string): boolean
    /** They can't be turned on: that would put other rules of the account in another order, and change what those do. */
    isBlocked(): boolean
    set(on: boolean): Promise<void>
    /** Puts them right, and turns them on for who hasn't chosen. For a device with notifications on. */
    keep(): Promise<void>
    /** For when no device wants notifications any more. Who had turned them off is still remembered. */
    leave(): Promise<void>
  }
  /** Asks the homeserver to push to this device through Web Push (worker/matrixPush.ts). */
  notifications: {
    /** Changes with every sign-in. */
    session: string
    /** With `contents`, the homeserver sends along who wrote, where, and the message as it has it. */
    register(target: {endpoint: string; key: string; auth: string; contents: boolean}): Promise<void>
    unregister(key: string): Promise<void>
    isRegistered(key: string): Promise<boolean>
    /** The keys of all of this person's devices with achat's notifications on. The homeserver takes one
     *  off when its device is signed out, wherever that's done. */
    registeredKeys(): Promise<string[]>
    /** Whether what a notification is about was read for certain, the newest last, by the server's ids: the server says so, or it was read here. The numbers
     *  of rooms and threads can be too low for a while after a start (src/chat/provenRead.ts). `threadId` is null for the room itself, and undefined if
     *  that isn't known. False also while nobody can say. Then achat finds out, so ask again soon. */
    areRead(messages: {roomId: string; threadId: string | null | undefined; eventIds: readonly string[]}): Promise<boolean>
  }
}

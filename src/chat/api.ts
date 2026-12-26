import type {Attachment, Attachments} from './attachments'

export type {Attachment, OutgoingAttachment} from './attachments'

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
  /** Messages this person wants to be told about, mentions included. */
  unread: number
  mentions: number
  /** Something new was said, including what `notify` keeps quiet. */
  quietNews: boolean
  /** By hand, to come back to. */
  markedUnread: boolean
  notify: NotifyMode
  favourite: boolean
  lowPriority: boolean
  lastActivity: number
  preview: string
}

export type NotifyMode = 'all' | 'mentions' | 'none'

export interface Reaction {
  key: string
  count: number
  mine: boolean
}

/** What someone wrote, on its way out. An object, so that mentions and formatting can join it. */
export interface OutgoingText {
  body: string
}

export interface Message {
  /** For telling messages apart in this list. It doesn't outlive the app being open. */
  id: string
  /** The server's id, the same for everyone. Null until the message is sent. */
  eventId: string | null
  roomId: string
  senderId: string
  senderName: string
  mine: boolean
  sentAt: number
  /** Matrix msgtype (`m.text`, `m.image`, `m.audio`…), `m.sticker`, `gallery`, `undecryptable`, or
   *  `unsupported` for something achat can't show, with the engine's name for it as the body. */
  kind: string
  /** The text, or a file's name. */
  body: string
  /** What the sender wrote with a file. */
  caption: string | null
  edited: boolean
  reactions: readonly Reaction[]
  /** `waiting`: a try failed, for example offline, and it will be tried again. `failed`: it won't. */
  status: 'sent' | 'sending' | 'waiting' | 'failed'
  /** Why it failed, if that's known and worth saying. */
  notSentBecause: string | null
  /** Why the shown content may not be what the sender wrote. The shell displays this, not
   *  renderers, so a custom one can't hide it. A `sign` is a small mark that explains itself. */
  trustIssue: {text: string; level: 'warning' | 'note' | 'sign'} | null
  /** For a photo, video, sound, file or sticker. */
  attachment: Attachment | null
  /** What the engine knows about it beyond this; its shape depends on `kind`. Written by the sender: don't trust it. */
  content: Readonly<Record<string, unknown>>
}

export interface Person {
  id: string
  name: string
  me: boolean
  /** For `pictures.url`. */
  picture: string | null
}

export interface RoomPerson extends Person {
  role: 'admin' | 'moderator' | null
  /** What the role comes from: the higher, the more they may do. */
  level: number
  /** Asked to join, but hasn't yet. */
  invited: boolean
}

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

export interface FoundMessage {
  /** The server's id for it. */
  id: string
  roomId: string
  roomName: string
  senderName: string
  body: string
  sentAt: number
  /** The words of `body` that matched. */
  matched: readonly string[]
}

/** How much of the history a search covers. `still-reading`: older messages are being fetched.
 *  `some-unreadable`: part of it couldn't be fetched or decrypted. `full`: only the newest are kept. */
export type SearchReach = 'everything' | 'still-reading' | 'some-unreadable' | 'full'

export interface Space {
  id: string
  name: string
  roomIds: ReadonlySet<string>
}

export interface ChatApi {
  /** Calls back after anything visible changed, at most once per frame or so. */
  subscribe(listener: () => void): () => void
  /** Goes up on every change; pairs with `subscribe` for useSyncExternalStore. */
  version(): number
  /** False until there's something to show, or it's known that there won't be. */
  ready(): boolean
  /** In no order that means anything. */
  rooms(): readonly RoomSummary[]
  room(roomId: string): RoomSummary | null
  messages(roomId: string): readonly Message[]
  /** Whether there may be history before what's loaded. Can turn true again: after a gap in
   *  syncing, the room restarts from its newest messages. */
  hasOlder(roomId: string): boolean
  /** Loads one page, which may contain nothing visible. */
  loadOlder(roomId: string): Promise<void>
  sendText(roomId: string, text: OutgoingText): Promise<void>
  markRead(roomId: string): Promise<void>
  media(message: Message): Promise<Blob>
  /** src/chat/attachments.ts */
  attachments: Attachments
  /** Your messages that haven't been sent (src/chat/outbox.ts). */
  outbox: {
    canRetry(message: Message): boolean
    retry(message: Message): Promise<void>
    canDrop(message: Message): boolean
    /** Rejects when it was sent after all. */
    drop(message: Message): Promise<void>
  }
  /** Changes to messages already sent (src/chat/changes.ts). */
  changes: {
    canEdit(message: Message): boolean
    edit(message: Message, text: OutgoingText): Promise<void>
    canCaption(message: Message): boolean
    /** Changes the text sent with a file, or adds some. Null takes it away. */
    setCaption(message: Message, text: OutgoingText | null): Promise<void>
    /** The same, but leaves alone what someone may have written meanwhile. False if the message
     *  has text by now, was deleted, or isn't loaded any more. */
    addCaption(message: Message, text: OutgoingText): Promise<boolean>
    canDelete(message: Message): boolean
    /** For everyone, and for good. */
    delete(message: Message): Promise<void>
  }
  /** How this person keeps their own list, on all their devices (src/chat/rooms.ts). */
  marks: {
    unread(roomId: string): Promise<void>
    favourite(roomId: string, on: boolean): Promise<void>
    lowPriority(roomId: string, on: boolean): Promise<void>
    /** `on` is what the account does for rooms without a setting of their own, or everything if that's nothing. */
    notify(roomId: string, mode: NotifyMode | 'on'): Promise<void>
  }
  /** Pictures of rooms and people (src/chat/pictures.ts). */
  pictures: {
    /** An address for an image element. The same picture gives the same one. */
    url(picture: string): Promise<string>
  }
  /** src/chat/people.ts */
  people: {
    /** Those with the most say first, then those who haven't joined yet. */
    inRoom(roomId: string): Promise<RoomPerson[]>
    /** Calls back when someone joins, leaves or changes. Returns how to stop. */
    watch(roomId: string, changed: () => void): () => void
    /** Everyone you have a direct chat with. */
    known(): Promise<Person[]>
    /** Asks the server. It knows people you share a room with, and those who are listed publicly. */
    find(text: string): Promise<Person[]>
    profile(personId: string): Promise<Person>
    invite(roomId: string, personId: string): Promise<void>
    remove(roomId: string, personId: string): Promise<void>
  }
  /** Starting, joining and leaving conversations (src/chat/joining.ts). Those that open one give its room id. */
  joining: {
    /** The person or room in a Matrix id, a room's address or a matrix.to link. */
    addressIn(text: string): Address | null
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
  /** What a room is like for everyone in it (src/chat/roomSettings.ts). */
  roomSettings: {
    /** What this person may do there. */
    allowed(roomId: string): Promise<{invite: boolean; change: boolean; remove(person: RoomPerson): boolean}>
    /** Whether someone new can read what was written before they came. Inviting them gives them the keys. */
    newcomersReadHistory(roomId: string): Promise<boolean>
    rename(roomId: string, name: string): Promise<void>
    setTopic(roomId: string, topic: string): Promise<void>
    /** Null removes it. */
    setPicture(roomId: string, picture: File | null): Promise<void>
  }
  /** Looks through messages on this device, encrypted ones too (src/chat/search.ts). */
  search: {
    /** Newest first. */
    messages(text: string, options?: {roomId?: string; skip?: number}): Promise<{found: FoundMessage[]; more: boolean}>
    /** What there is to search, null until it's known. `messages` grows as older ones are read and new ones arrive. */
    index(): {reach: SearchReach; messages: number} | null
  }
  /** Groups of rooms (src/chat/spaces.ts). */
  spaces: {
    list(): Space[]
  }
  /** Asks the homeserver to push to this device through Web Push (worker/matrixPush.ts). */
  notifications: {
    /** Changes with every sign-in. */
    session: string
    register(target: {endpoint: string; key: string; auth: string}): Promise<void>
    unregister(key: string): Promise<void>
    isRegistered(key: string): Promise<boolean>
  }
}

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
  encrypted: boolean
  invited: boolean
  unread: number
  lastActivity: number
  preview: string
}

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
}

export interface ChatApi {
  /** Calls back after anything visible changed, at most once per frame or so. */
  subscribe(listener: () => void): () => void
  /** Goes up on every change; pairs with `subscribe` for useSyncExternalStore. */
  version(): number
  /** False until there's something to show, or it's known that there won't be. */
  ready(): boolean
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
  join(roomId: string): Promise<void>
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
  /** src/chat/people.ts */
  people: {
    inRoom(roomId: string): Promise<Person[]>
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

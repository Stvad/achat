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
  /** User ids, in the order they reacted. */
  by: readonly string[]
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

/** The message a reply answers. */
export interface Quote {
  /** The server's id for it, for `history.showAround`. */
  id: string
  senderName: string | null
  text: string
  /** `unknown` until `replies.load` has fetched and checked it. `gone`: deleted, or nothing that can be shown. */
  state: 'unknown' | 'known' | 'gone'
  /** Show it with the quote: the server can make a reply quote a message it made up. */
  trustIssue: TrustIssue | null
}

/** What someone wrote, on its way out. */
export interface OutgoingText {
  /** May contain basic Markdown. */
  body: string
  /** Those whose words are no longer in `body` are left out. */
  mentions?: readonly Mention[]
  /** The message it answers. */
  replyTo?: Message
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
  /** What it answers. In a thread that is what the thread is about, unless it answers something in it. */
  replyTo: Quote | null
  /** Whether it's part of a thread. Answering it stays in the thread. */
  inThread: boolean
  /** On a message of yours: who has read it but none of your later ones, and hasn't written since. */
  seenBy: readonly string[]
  /** `waiting`: a try failed, for example offline, and it will be tried again. `failed`: it won't. */
  status: 'sent' | 'sending' | 'waiting' | 'failed'
  /** Why it failed, if that's known and worth saying. */
  notSentBecause: string | null
  /** The shell displays this, not renderers, so a custom one can't hide it. */
  trustIssue: TrustIssue | null
  /** What the engine knows about it beyond this; its shape depends on `kind`. Written by the sender: don't trust it. */
  content: Readonly<Record<string, unknown>>
}

export interface Person {
  id: string
  /** With the id where they could be mistaken for someone else. */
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
  /** Sends basic Markdown as formatted text too. */
  sendText(roomId: string, text: OutgoingText): Promise<void>
  sendFile(roomId: string, file: File): Promise<void>
  join(roomId: string): Promise<void>
  media(message: Message): Promise<Blob>
  /** Which part of a conversation `messages` returns: the newest, or a part further back (src/chat/history.ts). */
  history: {
    /** Whether there may be messages before the ones shown. Can turn true again: after a gap in
     *  syncing, the room restarts from its newest messages. */
    hasOlder(roomId: string): boolean
    /** Loads one page, which may contain nothing visible. */
    loadOlder(roomId: string): Promise<void>
    /** Whether messages are missing between the ones shown and the newest. */
    hasNewer(roomId: string): boolean
    loadNewer(roomId: string): Promise<void>
    /** Goes to the part around a message, given the server's id, and answers with the message's own id. */
    showAround(roomId: string, eventId: string): Promise<string>
    showNewest(roomId: string): void
  }
  /** src/chat/reading.ts */
  reading: {
    /** Shows the part of the room with the first message you haven't read, and answers with its id. Null when there's none. */
    goToFirstUnread(roomId: string): Promise<string | null>
    /** Up to a message, or everything. Clears the unread count. */
    markRead(roomId: string, upTo?: Message): Promise<void>
    /** User ids of others who are writing. */
    typing(roomId: string): readonly string[]
    /** Does nothing when you don't share it. Lasts a few seconds, so repeat it. */
    setTyping(roomId: string, typing: boolean): Promise<void>
    sharing(): Sharing
    share(change: Partial<Sharing>): Promise<void>
  }
  /** src/chat/replies.ts */
  replies: {
    canReply(message: Message): boolean
    /** Fetches what a message replies to, unless it's loaded. Call it each time a quote is shown,
     *  because the original may have been deleted since. */
    load(message: Message): Promise<void>
  }
  /** Your messages that haven't been sent (src/chat/outbox.ts). */
  outbox: {
    canRetry(message: Message): boolean
    retry(message: Message): Promise<void>
    canDrop(message: Message): boolean
    /** Rejects when it was sent after all. */
    drop(message: Message): Promise<void>
  }
  /** src/chat/reactions.ts */
  reactions: {
    canReact(message: Message): boolean
    /** Adds your reaction, or takes it back. */
    toggle(message: Message, key: string): Promise<void>
    /** The ones you use most, first. */
    frequent(): Promise<readonly string[]>
  }
  /** Changes to messages already sent (src/chat/changes.ts). */
  changes: {
    canEdit(message: Message): boolean
    /** Whether editing would drop formatting from another app, hidden words included. */
    losesFormatting(message: Message): boolean
    edit(message: Message, text: OutgoingText): Promise<void>
    canDelete(message: Message): boolean
    /** For everyone, and for good. */
    delete(message: Message): Promise<void>
  }
  /** src/chat/people.ts */
  people: {
    /** Your own user id. */
    me: string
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

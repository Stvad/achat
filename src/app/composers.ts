import type {Mention, Message, OutgoingText} from '@/chat/api'

/** What the text box is for right now, when that isn't a new message: a reply, an edit. */
export interface ComposerMode {
  /** Shown above the text box, next to a button that cancels. */
  label: string
  /** Under the label, cut to one line: the words it's about. */
  quote?: string
  /** What's being answered, for controls beside the text box that send something themselves. */
  replyTo?: Message
  /** Text to start from. The person's own draft comes back afterwards. */
  text?: string
  /** Whom that text mentions. */
  mentions?: readonly Mention[]
  send(text: OutgoingText): Promise<void>
}

export interface Draft {
  text: string
  mode: ComposerMode | null
  /** People picked for what's written here. Some may have been deleted from it since. */
  mentions: readonly Mention[]
}

type Text = Pick<Draft, 'text' | 'mentions'>

interface Entry extends Draft {
  /** The person's draft, while a mode with its own text is on. */
  aside: Text | null
}

export interface Composers {
  subscribe(listener: () => void): () => void
  read(roomId: string): Draft
  setText(roomId: string, text: string): void
  /** Adds text under the person's draft, also while the draft is put aside. */
  append(roomId: string, text: string): void
  /** Remembers whom these words in the text stand for. */
  mention(roomId: string, mention: Mention): void
  start(roomId: string, mode: ComposerMode): void
  /** Ends the mode. After sending, the text box is emptied too. */
  finish(roomId: string, how?: {sent?: boolean}): void
  /** Puts back text that didn't send, with its mode. What was typed since stays too. */
  restore(roomId: string, text: OutgoingText, mode: ComposerMode | null): void
}

const NOTHING: Text = {text: '', mentions: []}
const EMPTY: Entry = {...NOTHING, mode: null, aside: null}

/** Of two people for the same words, the one picked last. */
const both = (before: readonly Mention[], more: readonly Mention[]) => [...before.filter(({text}) => !more.some(mention => mention.text === text)), ...more]
const join = (first: Text, second: Text): Text => ({text: [first.text, second.text].filter(Boolean).join('\n'), mentions: both(first.mentions, second.mentions)})

export const createComposers = (): Composers => {
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  const get = (roomId: string) => entries.get(roomId) ?? EMPTY
  const set = (roomId: string, entry: Entry) => {
    entries.set(roomId, entry)
    listeners.forEach(listener => listener())
  }
  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: get,
    setText: (roomId, text) => set(roomId, {...get(roomId), text}),
    append: (roomId, text) => {
      const now = get(roomId)
      const added = {text, mentions: []}
      set(roomId, now.aside ? {...now, aside: join(now.aside, added)} : {...now, ...join(now, added)})
    },
    mention: (roomId, mention) => set(roomId, {...get(roomId), mentions: both(get(roomId).mentions, [mention])}),
    start: (roomId, mode) => {
      const {text, mentions, aside} = get(roomId)
      const draft = aside ?? {text, mentions}
      set(roomId, mode.text === undefined ? {...draft, mode, aside: null} : {text: mode.text, mentions: mode.mentions ?? [], mode, aside: draft})
    },
    finish: (roomId, {sent = false} = {}) => {
      const {text, mentions, aside} = get(roomId)
      set(roomId, {...(aside ?? (sent ? NOTHING : {text, mentions})), mode: null, aside: null})
    },
    restore: (roomId, {body, mentions = []}, mode) => {
      const now = get(roomId)
      const failed = {text: body, mentions}
      if (mode?.text !== undefined) set(roomId, {...failed, mode, aside: join(now, now.aside ?? NOTHING)})
      else if (now.aside) set(roomId, {...now, aside: join(failed, now.aside)})
      // Not put aside, because a mode without its own text, such as a reply, leaves everything in the box.
      else set(roomId, {...join(failed, now), mode: now.mode ?? mode, aside: null})
    },
  }
}

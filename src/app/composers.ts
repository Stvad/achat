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

interface Entry extends Draft {
  aside: string | null
}

export interface Composers {
  subscribe(listener: () => void): () => void
  read(roomId: string): Draft
  setText(roomId: string, text: string): void
  /** Remembers whom these words in the text stand for. */
  mention(roomId: string, mention: Mention): void
  start(roomId: string, mode: ComposerMode): void
  /** Ends the mode. After sending, the text box is emptied too. */
  finish(roomId: string, how?: {sent?: boolean}): void
  /** Puts back text that didn't send, with its mode. What was typed since stays too. */
  restore(roomId: string, text: OutgoingText, mode: ComposerMode | null): void
}

const EMPTY: Entry = {text: '', mode: null, mentions: [], aside: null}

const join = (...texts: (string | null)[]) => texts.filter(Boolean).join('\n')

/** Of two people for the same words, the one picked last. */
const both = (before: readonly Mention[], more: readonly Mention[] = []) => [...before.filter(({text}) => !more.some(mention => mention.text === text)), ...more]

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
    mention: (roomId, mention) => set(roomId, {...get(roomId), mentions: both(get(roomId).mentions, [mention])}),
    start: (roomId, mode) => {
      const {text, aside, mentions: before} = get(roomId)
      // Those of a draft put aside stay, for when it comes back.
      const mentions = both(before, mode.mentions)
      set(roomId, mode.text === undefined ? {text: aside ?? text, mode, mentions, aside: null} : {text: mode.text, mode, mentions, aside: aside ?? text})
    },
    finish: (roomId, {sent = false} = {}) => {
      const {text, aside, mentions} = get(roomId)
      const left = aside ?? (sent ? '' : text)
      set(roomId, {text: left, mode: null, mentions: left ? mentions : [], aside: null})
    },
    restore: (roomId, {body, mentions}, mode) => {
      const now = {...get(roomId), mentions: both(get(roomId).mentions, mentions)}
      if (mode) set(roomId, {...now, text: body, mode, aside: now.mode ? join(now.text, now.aside) : now.text})
      else if (now.mode) set(roomId, {...now, aside: join(body, now.aside)})
      else set(roomId, {...now, text: join(body, now.text)})
    },
  }
}
